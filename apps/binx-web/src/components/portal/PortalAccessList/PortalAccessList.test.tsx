import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/(portal)/portal/access/actions", () => ({ updatePortalAccessAction: vi.fn(async () => ({})) }));

import { updatePortalAccessAction } from "@/app/(portal)/portal/access/actions";
import { PortalPreviewProvider } from "@/components/portal/PortalPreview/PortalPreviewProvider";
import type { PortalAccessItem } from "@/lib/client-access-client";
import PortalAccessList from "./PortalAccessList";

const update = vi.mocked(updatePortalAccessAction);

const item = (over: Partial<PortalAccessItem>): PortalAccessItem => ({
  id: "i1",
  platform: "wordpress",
  name: "WordPress",
  account: null,
  grant_label: "Email to invite",
  grant_to: "web@pixel.example",
  note: null,
  status: "requested",
  sent_back_note: null,
  shared_at: null,
  confirmed_at: null,
  removed_at: null,
  created_at: "2027-01-05T10:00:00Z",
  steps: ["Open Users", "Add us"],
  removal_steps: ["Find us", "Delete us"],
  help_url: "https://example.com/help",
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("PortalAccessList", () => {
  it("shows the steps, copies the agency's detail and marks it shared", async () => {
    const user = userEvent.setup();
    render(<PortalAccessList agencyName="Pixel Forge" items={[item({ note: "Administrator, please" })]} />);
    expect(screen.getByText("Open Users")).toBeInTheDocument();
    expect(screen.getByText("Administrator, please")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Copy email to invite/ }));
    expect(await navigator.clipboard.readText()).toBe("web@pixel.example");
    await user.click(screen.getByRole("button", { name: "I've shared WordPress" }));
    expect(update).toHaveBeenCalledWith("i1", "shared");
  });

  it("explains what went wrong when it was sent back", () => {
    render(<PortalAccessList agencyName="Pixel Forge" items={[item({ sent_back_note: "The invitation expired" })]} />);
    expect(screen.getByText(/The invitation expired/)).toHaveTextContent("Pixel Forge couldn't get in yet:");
  });

  it("gives the removal steps when the agency asks for access to be removed", async () => {
    render(<PortalAccessList agencyName="Pixel Forge" items={[item({ status: "removing" })]} />);
    const todo = screen.getByRole("region", { name: "To do" });
    expect(within(todo).getByText("Delete us")).toBeInTheDocument();
    expect(within(todo).queryByText("Open Users")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "I've removed access to WordPress" }));
    expect(update).toHaveBeenCalledWith("i1", "removed");
  });

  it("lets the client take access back at any time, after checking", async () => {
    render(<PortalAccessList agencyName="Pixel Forge" items={[item({ status: "confirmed" })]} />);
    await userEvent.click(screen.getByText("How to remove access"));
    await userEvent.click(screen.getByRole("button", { name: "I've removed access to WordPress" }));
    expect(update).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Yes, I've removed them" }));
    expect(update).toHaveBeenCalledWith("i1", "removed");
  });

  it("is read-only in a staff preview", () => {
    render(
      <PortalPreviewProvider value={{ clientId: "c", clientName: "N", contactId: null, contactName: "C", staffName: "S", contacts: [] }}>
        <PortalAccessList agencyName="Pixel Forge" items={[item({})]} />
      </PortalPreviewProvider>,
    );
    expect(screen.getByRole("button", { name: "I've shared WordPress" })).toBeDisabled();
  });
});
