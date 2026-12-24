import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/(app)/clients/[clientId]/access/actions", () => ({
  confirmAccessAction: vi.fn(async () => ({})),
  deleteAccessAction: vi.fn(async () => ({})),
  markRemovedAction: vi.fn(async () => ({})),
  remindAccessAction: vi.fn(async () => ({})),
  requestRemovalAction: vi.fn(async () => ({})),
  sendBackAccessAction: vi.fn(async () => ({})),
  updateAccessAction: vi.fn(async () => ({})),
}));

import * as actions from "@/app/(app)/clients/[clientId]/access/actions";
import type { AccessItem } from "@/lib/client-access-client";
import { toast } from "sonner";
import ClientAccessPanel from "./ClientAccessPanel";

const item = (over: Partial<AccessItem>): AccessItem => ({
  id: "i1",
  platform: "google_ads",
  name: "Google Ads",
  account: null,
  grant_label: "Email to invite",
  grant_to: "ads@pixel.example",
  note: null,
  status: "requested",
  sent_back_note: null,
  shared_at: null,
  confirmed_at: null,
  removed_at: null,
  created_at: "2027-01-05T10:00:00Z",
  last_reminded_at: null,
  shared_by_name: null,
  confirmed_by_name: null,
  ...over,
});

const show = (items: AccessItem[], workHasEnded = false) =>
  render(
    <ClientAccessPanel agencyId="a1" clientId="c1" clientName="Northwind" items={items} workHasEnded={workHasEnded} />,
  );

beforeEach(() => vi.clearAllMocks());

describe("ClientAccessPanel", () => {
  it("offers only what makes sense for where each account is", () => {
    show([
      item({ id: "1", name: "Meta", status: "requested" }),
      item({ id: "2", name: "Ads", status: "shared" }),
      item({ id: "3", name: "Shop", status: "confirmed" }),
      item({ id: "4", name: "Host", status: "removing" }),
      item({ id: "5", name: "Mail", status: "removed", removed_at: "2027-01-08T10:00:00Z" }),
    ]);
    const labels = screen.getAllByRole("listitem").map((row) => within(row).getAllByRole("button").map((b) => b.textContent));
    expect(labels).toEqual([
      ["Edit", "Already works", "Delete"],
      ["It works", "Doesn't work"],
      ["Stopped working", "Ask to remove", "Mark as removed"],
      ["Mark as removed"],
      ["Delete"],
    ]);
    expect(screen.getAllByRole("listitem")[4]).toHaveTextContent("Removed Jan 8, 2027");
  });

  it("sends an account back with the reason", async () => {
    show([item({ status: "shared" })]);
    await userEvent.click(screen.getByRole("button", { name: "Doesn't work: Google Ads" }));
    await userEvent.type(screen.getByLabelText(/What's wrong/), "The invitation expired");
    await userEvent.click(screen.getByRole("button", { name: "Send back" }));
    expect(actions.sendBackAccessAction).toHaveBeenCalledWith("a1", "c1", "i1", "The invitation expired");
  });

  it("keeps the form open when saving fails", async () => {
    vi.mocked(actions.updateAccessAction).mockResolvedValueOnce({ error: "Nope" });
    show([item({})]);
    await userEvent.click(screen.getByRole("button", { name: "Edit: Google Ads" }));
    const field = screen.getByLabelText("Email to invite");
    await userEvent.clear(field);
    await userEvent.type(field, "new@pixel.example");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(actions.updateAccessAction).toHaveBeenCalledWith("a1", "c1", "i1", { grant_to: "new@pixel.example", account: null, note: null });
    expect(toast.error).toHaveBeenCalledWith("Nope");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("reminds the client only while something is waiting on them", async () => {
    const { unmount } = show([item({ status: "confirmed" })]);
    expect(screen.queryByRole("button", { name: "Send a reminder" })).toBeNull();
    unmount();
    show([item({ last_reminded_at: "2027-01-07T10:00:00Z" })]);
    expect(screen.getByText(/1 waiting on/)).toHaveTextContent("1 waiting on Northwind · Last reminded Jan 7, 2027");
    await userEvent.click(screen.getByRole("button", { name: "Send a reminder" }));
    expect(actions.remindAccessAction).toHaveBeenCalledWith("a1", "c1");
  });

  it("suggests asking for everything back once the work has ended", async () => {
    show([item({ id: "1", status: "confirmed" }), item({ id: "2", name: "Shop", status: "shared" }), item({ id: "3", name: "Old", status: "removed" })], true);
    await userEvent.click(screen.getByRole("button", { name: "Ask to remove all" }));
    await userEvent.click(await screen.findByRole("button", { name: "Ask them" }));
    expect(actions.requestRemovalAction).toHaveBeenCalledWith("a1", "c1", ["1", "2"]);
  });
});
