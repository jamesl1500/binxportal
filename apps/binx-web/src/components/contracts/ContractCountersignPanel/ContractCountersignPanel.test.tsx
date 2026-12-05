import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/app/(app)/contracts/actions", () => ({ countersignContractAction: vi.fn() }));

import { toast } from "sonner";

import { countersignContractAction } from "@/app/(app)/contracts/actions";

import ContractCountersignPanel from "./ContractCountersignPanel";

const countersign = vi.mocked(countersignContractAction);
const CONSENT = "I agree to sign this document electronically.";
const HASH = "a".repeat(64);
const props = {
  agencyId: "a1",
  contractId: "c1",
  clientName: "Jane Prospect",
  consentText: CONSENT,
  documentHash: HASH,
  signerName: "Olivia Owner",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ContractCountersignPanel", () => {
  it("countersigns after the e-sign consent", async () => {
    countersign.mockResolvedValueOnce({ contract: {} as never });
    const user = userEvent.setup();
    render(<ContractCountersignPanel {...props} canSign />);

    expect(screen.getByText(/Jane Prospect has signed/)).toBeInTheDocument();
    expect(screen.getByText("Signing as Olivia Owner")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Countersign contract" });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: CONSENT }));
    await user.click(submit);

    expect(countersign).toHaveBeenCalledWith("a1", "c1", true, HASH);
    expect(toast.success).toHaveBeenCalled();
  });

  it("shows binx-api's refusal", async () => {
    countersign.mockResolvedValueOnce({ error: "This isn't the version the client signed." });
    const user = userEvent.setup();
    render(<ContractCountersignPanel {...props} canSign />);
    await user.click(screen.getByRole("checkbox", { name: CONSENT }));
    await user.click(screen.getByRole("button", { name: "Countersign contract" }));
    expect(toast.error).toHaveBeenCalledWith("This isn't the version the client signed.");
  });

  it("tells members an owner or admin has to sign", () => {
    render(<ContractCountersignPanel {...props} canSign={false} />);
    expect(screen.queryByRole("button", { name: "Countersign contract" })).not.toBeInTheDocument();
    expect(screen.getByText(/owner or admin/)).toBeInTheDocument();
  });
});
