import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { decideApprovalAction } from "@/app/approvals/public/actions";
import type { PublicApproval } from "@/lib/approval-links";

import ApprovalReview from "./ApprovalReview";

vi.mock("@/app/approvals/public/actions", () => ({ decideApprovalAction: vi.fn() }));
const decide = vi.mocked(decideApprovalAction);

const card = (id: string, status = "pending", note: string | null = null) => ({
  id,
  type: "note",
  text: `Headline ${id}`,
  url: null,
  file_name: null,
  color: null,
  version_number: 2,
  status,
  note,
});
const approval = (...cards: ReturnType<typeof card>[]) =>
  ({ agency_name: "Harbor Lane", cards }) as unknown as PublicApproval;

describe("ApprovalReview", () => {
  beforeEach(() => decide.mockReset());

  it("asks for a name before sending anything", async () => {
    render(<ApprovalReview token="t" initial={approval(card("a"))} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your name first");
    expect(screen.getByLabelText("Your name")).toHaveFocus();
    expect(decide).not.toHaveBeenCalled();
  });

  it("approves everything waiting, at the versions on screen", async () => {
    decide.mockResolvedValue({ approval: approval(card("a", "approved"), card("b", "approved")) });
    render(<ApprovalReview token="t" initial={approval(card("a"), card("b"))} />);
    await userEvent.type(screen.getByLabelText("Your name"), " Robin ");
    await userEvent.click(screen.getByRole("button", { name: "Approve all (2)" }));
    expect(decide).toHaveBeenCalledWith("t", {
      name: "Robin",
      status: "approved",
      note: null,
      cards: [
        { id: "a", version_number: 2 },
        { id: "b", version_number: 2 },
      ],
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Harbor Lane has your answer");
  });

  it("sends a note with a change request, and shows a refusal", async () => {
    decide.mockResolvedValue({ error: "This changed since you opened it" });
    render(<ApprovalReview token="t" initial={approval(card("a"), card("b"))} />);
    await userEvent.type(screen.getByLabelText("Your name"), "Robin");
    await userEvent.click(screen.getByRole("button", { name: "Request changes to option 2" }));
    await userEvent.type(screen.getByLabelText("What should change?"), "Shorter");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(decide.mock.calls[0][1]).toMatchObject({
      status: "changes_requested",
      note: "Shorter",
      cards: [{ id: "b", version_number: 2 }],
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("This changed since you opened it");
  });
});
