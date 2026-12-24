import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/(app)/clients/[clientId]/access/actions", () => ({ requestAccessAction: vi.fn(async () => ({})) }));

import { requestAccessAction } from "@/app/(app)/clients/[clientId]/access/actions";
import type { AccessPlatform } from "@/lib/client-access-client";
import RequestAccessDialog from "./RequestAccessDialog";

const request = vi.mocked(requestAccessAction);

const platform = (key: string, name: string, over: Partial<AccessPlatform> = {}): AccessPlatform => ({
  key,
  name,
  group: "Google",
  grant_label: "Email to invite",
  grant_help: "The Google account your team will use.",
  steps: [],
  last_grant_to: null,
  ...over,
});

const platforms = [
  platform("google_ads", "Google Ads", { last_grant_to: "ads@pixel.example" }),
  platform("wordpress", "WordPress"),
  platform("meta", "Facebook and Instagram", { grant_label: "Business portfolio ID" }),
  platform("other", "Something else", { grant_label: "Person or email to add" }),
];

const openDialog = async () => {
  render(<RequestAccessDialog agencyId="a1" clientId="c1" clientName="Northwind" platforms={platforms} />);
  await userEvent.click(screen.getByRole("button", { name: "Request access" }));
};

beforeEach(() => vi.clearAllMocks());

describe("RequestAccessDialog", () => {
  it("fills in what's known and sends everything as one request", async () => {
    await openDialog();
    await userEvent.click(screen.getByRole("checkbox", { name: "Google Ads" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "WordPress" }));
    // WordPress wants the same kind of detail, so it starts from the same email.
    for (const field of screen.getAllByLabelText("Email to invite")) expect(field).toHaveValue("ads@pixel.example");
    // A Meta ID is a different thing altogether.
    await userEvent.click(screen.getByRole("checkbox", { name: "Facebook and Instagram" }));
    expect(screen.getByLabelText("Business portfolio ID")).toHaveValue("");
    await userEvent.click(screen.getByRole("checkbox", { name: "Facebook and Instagram" }));

    await userEvent.click(screen.getByRole("button", { name: "Request 2 accounts" }));
    expect(request).toHaveBeenCalledWith("a1", "c1", [
      { platform: "google_ads", name: null, account: null, grant_to: "ads@pixel.example", note: null },
      { platform: "wordpress", name: null, account: null, grant_to: "ads@pixel.example", note: null },
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("needs at least one account, and a name for something else", async () => {
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one account.");
    await userEvent.click(screen.getByRole("checkbox", { name: "Something else" }));
    expect(screen.getByLabelText("What is it?")).toBeRequired();
    expect(request).not.toHaveBeenCalled();
  });

  it("stays open with what was typed when it can't be sent", async () => {
    request.mockResolvedValueOnce({ error: "Google Ads is already on the list" });
    await openDialog();
    await userEvent.click(screen.getByRole("checkbox", { name: "Google Ads" }));
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Google Ads is already on the list");
    expect(screen.getByLabelText("Email to invite")).toHaveValue("ads@pixel.example");
  });
});
