import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import ApprovalLinkDialog from "./ApprovalLinkDialog";
import type { BoardCanvasActions } from "./BoardCanvasContext";

const setup = (actions: Partial<BoardCanvasActions>) => {
  const onClose = vi.fn();
  render(<ApprovalLinkDialog itemId="i1" actions={actions as BoardCanvasActions} onClose={onClose} />);
  return onClose;
};

describe("ApprovalLinkDialog", () => {
  it("creates the link on opening and can turn it off", async () => {
    const createApprovalLink = vi
      .fn()
      .mockResolvedValue({ link: { url: "https://x.test/approvals/public?token=t", expires_at: "2027-01-21T12:00:00Z" } });
    const deleteApprovalLink = vi.fn().mockResolvedValue({});
    const onClose = setup({ createApprovalLink, deleteApprovalLink });
    expect(await screen.findByRole("textbox", { name: "Approval link" })).toHaveValue(
      "https://x.test/approvals/public?token=t",
    );
    expect(createApprovalLink).toHaveBeenCalledWith("i1");
    await userEvent.click(screen.getByRole("button", { name: "Turn off link" }));
    expect(deleteApprovalLink).toHaveBeenCalledWith("i1");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says why a link couldn't be made", async () => {
    setup({ createApprovalLink: vi.fn().mockResolvedValue({ error: "Nothing to approve here" }) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing to approve here");
  });
});
