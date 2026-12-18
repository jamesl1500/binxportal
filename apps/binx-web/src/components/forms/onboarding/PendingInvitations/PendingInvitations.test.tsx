import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(auth)/onboarding/two/actions", () => ({ joinInvitedAgencyAction: vi.fn() }));

import { joinInvitedAgencyAction } from "@/app/(auth)/onboarding/two/actions";
import type { MyAgencyInvitation } from "@/lib/agencies";
import PendingInvitations from "./PendingInvitations";

const mocked = vi.mocked(joinInvitedAgencyAction);

const invite = (overrides: Partial<MyAgencyInvitation> = {}): MyAgencyInvitation => ({
  id: "inv-1",
  agency_name: "Cedar Works",
  role: "admin",
  invited_by_name: "Avery Stone",
  expires_at: "2027-01-01T00:00:00Z",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocked.mockResolvedValue(undefined as never);
});

describe("PendingInvitations", () => {
  it("says who invited them, to what, and in which role", () => {
    render(<PendingInvitations invitations={[invite()]} />);
    expect(screen.getByRole("heading", { name: "You've been invited" })).toBeInTheDocument();
    expect(screen.getByText("Avery Stone invited you as an admin.")).toBeInTheDocument();
  });

  it("joins the chosen agency", async () => {
    render(
      <PendingInvitations
        invitations={[invite(), invite({ id: "inv-2", agency_name: "Harbor Lane", role: "member" })]}
      />,
    );
    expect(screen.getByText("Avery Stone invited you as a member.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Join Harbor Lane" }));
    expect(mocked).toHaveBeenCalledWith("inv-2");
  });

  it("surfaces the action's error", async () => {
    mocked.mockResolvedValueOnce({ error: "This invitation is no longer available" });
    render(<PendingInvitations invitations={[invite()]} />);
    await userEvent.click(screen.getByRole("button", { name: "Join Cedar Works" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This invitation is no longer available");
  });
});
