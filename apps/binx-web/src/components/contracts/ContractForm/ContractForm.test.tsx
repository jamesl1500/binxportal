import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock("@/app/(app)/contracts/actions", () => ({
  createContractAction: vi.fn(),
  updateContractAction: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { createContractAction, updateContractAction } from "@/app/(app)/contracts/actions";
import { toast } from "sonner";

import ContractForm from "./ContractForm";

const mockedCreate = vi.mocked(createContractAction);
const mockedUpdate = vi.mocked(updateContractAction);

const clients = [
  { id: "client-1", name: "Acme Co", primaryContactName: "Wile Coyote", primaryContactEmail: "wile@acme.example" },
  { id: "client-2", name: "Globex", primaryContactName: null, primaryContactEmail: null },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ContractForm", () => {
  it("creates a draft with the title typed and the client picked", async () => {
    mockedCreate.mockResolvedValueOnce({ contract: { id: "c1" } as never });
    const user = userEvent.setup();
    render(<ContractForm agencyId="a1" clients={clients} />);

    await user.type(screen.getByLabelText("Title"), "Master services agreement");
    await user.selectOptions(screen.getByLabelText("Client"), "client-1");
    expect(screen.getByLabelText("Recipient name")).toHaveValue("Wile Coyote");
    expect(screen.getByLabelText("Recipient email")).toHaveValue("wile@acme.example");

    await user.click(screen.getByRole("button", { name: "Create draft" }));

    expect(mockedCreate).toHaveBeenCalledWith(
      "a1",
      expect.objectContaining({
        clientId: "client-1",
        title: "Master services agreement",
        recipientName: "Wile Coyote",
        recipientEmail: "wile@acme.example",
      }),
    );
    expect(mockPush).toHaveBeenCalledWith("/contracts/c1");
  });

  it("refuses to submit without a title", async () => {
    const user = userEvent.setup();
    render(<ContractForm agencyId="a1" clients={clients} />);
    await user.click(screen.getByRole("button", { name: "Create draft" }));
    expect(toast.error).toHaveBeenCalledWith("Give this contract a title");
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it("toasts an error the action returns", async () => {
    mockedCreate.mockResolvedValueOnce({ error: "Unable to create contract" });
    const user = userEvent.setup();
    render(<ContractForm agencyId="a1" clients={clients} />);
    await user.type(screen.getByLabelText("Title"), "MSA");
    await user.click(screen.getByRole("button", { name: "Create draft" }));
    expect(toast.error).toHaveBeenCalledWith("Unable to create contract");
  });

  it("edits an existing contract via update", async () => {
    mockedUpdate.mockResolvedValueOnce({ contract: { id: "c1" } as never });
    const user = userEvent.setup();
    render(
      <ContractForm
        agencyId="a1"
        clients={clients}
        contract={
          {
            id: "c1",
            title: "Old title",
            client_id: null,
            lead_id: null,
            recipient_name: null,
            recipient_email: null,
            content: null,
            valid_until: null,
            requires_countersign: false,
          } as never
        }
      />,
    );
    const title = screen.getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "New title");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mockedUpdate).toHaveBeenCalledWith("a1", "c1", expect.objectContaining({ title: "New title" }));
  });
});
