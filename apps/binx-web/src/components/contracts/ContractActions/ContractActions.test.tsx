import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/app/(app)/contracts/actions", () => ({
  deleteContractAction: vi.fn(),
  sendContractAction: vi.fn(),
}));

Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });

import { deleteContractAction, sendContractAction } from "@/app/(app)/contracts/actions";
import { toast } from "sonner";
import ContractActions from "./ContractActions";

const del = vi.mocked(deleteContractAction);
const send = vi.mocked(sendContractAction);

const contract = (status: string, overrides: Record<string, unknown> = {}) =>
  ({
    id: "c1",
    title: "Master services agreement",
    status,
    display_status: status,
    recipient_email: "jamie@example.com",
    share_url: "https://app.example.com/contracts/public?token=tok",
    ...overrides,
  }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  del.mockResolvedValue({} as never);
  send.mockResolvedValue({} as never);
});

describe("ContractActions", () => {
  it("draft shows Edit, Delete and Send", () => {
    render(<ContractActions agencyId="a1" contract={contract("draft")} />);
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/contracts/c1/edit");
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send contract" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /copy share link/i })).not.toBeInTheDocument();
  });

  it("deletes a draft through the confirm dialog", async () => {
    render(<ContractActions agencyId="a1" contract={contract("draft")} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Delete Master services agreement?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete contract" }));
    expect(del).toHaveBeenCalledWith("a1", "c1");
  });

  it("sends a draft via the confirm dialog, prefilled with the recipient email", async () => {
    render(<ContractActions agencyId="a1" contract={contract("draft")} />);
    await userEvent.click(screen.getByRole("button", { name: "Send contract" }));
    expect(await screen.findByText("Send Master services agreement?")).toBeInTheDocument();
    expect(screen.getByLabelText("Recipient email")).toHaveValue("jamie@example.com");
    await userEvent.click(screen.getAllByRole("button", { name: "Send contract" }).at(-1)!);
    expect(send).toHaveBeenCalledWith("a1", "c1", "jamie@example.com");
  });

  it("sent contract hides edit/delete/send and shows a status hint plus copy link", () => {
    render(<ContractActions agencyId="a1" contract={contract("sent")} />);
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send contract" })).toBeNull();
    expect(screen.getByText(/waiting on the recipient/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /copy share link/i })).toBeInTheDocument();
  });

  it("copies the share link", async () => {
    render(<ContractActions agencyId="a1" contract={contract("signed")} />);
    await userEvent.click(screen.getByRole("button", { name: /copy share link/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "https://app.example.com/contracts/public?token=tok",
    );
    expect(toast.success).toHaveBeenCalledWith("Share link copied");
  });

  it("toasts an error the action returns", async () => {
    del.mockResolvedValueOnce({ error: "Cannot delete a sent contract" } as never);
    render(<ContractActions agencyId="a1" contract={contract("draft")} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete contract" }));
    expect(toast.error).toHaveBeenCalledWith("Cannot delete a sent contract");
  });
});
