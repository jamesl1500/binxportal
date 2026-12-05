import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/app/contracts/public/actions", () => ({
  signPublicContractAction: vi.fn(),
  declinePublicContractAction: vi.fn(),
}));

import { declinePublicContractAction, signPublicContractAction } from "@/app/contracts/public/actions";
import { toast } from "sonner";
import PublicContractActions from "./PublicContractActions";

const sign = vi.mocked(signPublicContractAction);
const CONSENT = "I agree to sign this document electronically.";
const HASH = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const props = { consentText: CONSENT, documentHash: HASH };
const decline = vi.mocked(declinePublicContractAction);

beforeEach(() => {
  vi.clearAllMocks();
  sign.mockResolvedValue({} as never);
  decline.mockResolvedValue({} as never);
});

describe("PublicContractActions", () => {
  it("shows the sign form prefilled with the recipient name and submits it", async () => {
    const user = userEvent.setup();
    render(<PublicContractActions token="tok" recipientName="Jamie Rivera" {...props} />);

    await user.click(screen.getByRole("button", { name: "Sign this contract" }));
    expect(screen.getByLabelText("Your name")).toHaveValue("Jamie Rivera");

    await user.type(screen.getByLabelText("Your email"), "jamie@example.com");
    expect(screen.getByRole("button", { name: "Sign contract" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: CONSENT }));
    await user.click(screen.getByRole("button", { name: "Sign contract" }));

    expect(sign).toHaveBeenCalledWith("tok", "Jamie Rivera", "jamie@example.com", true, HASH);
  });

  it("shows the decline form and submits an optional reason", async () => {
    const user = userEvent.setup();
    render(<PublicContractActions token="tok" {...props} />);

    await user.click(screen.getByRole("button", { name: "Decline" }));
    await user.type(screen.getByLabelText("Reason (optional)"), "Went with another agency");
    await user.click(screen.getByRole("button", { name: "Decline contract" }));

    expect(decline).toHaveBeenCalledWith("tok", "Went with another agency");
  });

  it("declines with a null reason when left blank", async () => {
    const user = userEvent.setup();
    render(<PublicContractActions token="tok" {...props} />);

    await user.click(screen.getByRole("button", { name: "Decline" }));
    await user.click(screen.getByRole("button", { name: "Decline contract" }));

    expect(decline).toHaveBeenCalledWith("tok", null);
  });

  it("toasts an error the action returns", async () => {
    sign.mockResolvedValueOnce({ error: "This contract has expired" } as never);
    const user = userEvent.setup();
    render(<PublicContractActions token="tok" {...props} />);

    await user.click(screen.getByRole("button", { name: "Sign this contract" }));
    await user.type(screen.getByLabelText("Your name"), "Jamie Rivera");
    await user.type(screen.getByLabelText("Your email"), "jamie@example.com");
    await user.click(screen.getByRole("checkbox", { name: CONSENT }));
    await user.click(screen.getByRole("button", { name: "Sign contract" }));

    expect(toast.error).toHaveBeenCalledWith("This contract has expired");
  });

  it("goes back to the choice from either form", async () => {
    const user = userEvent.setup();
    render(<PublicContractActions token="tok" {...props} />);

    await user.click(screen.getByRole("button", { name: "Sign this contract" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Sign this contract" })).toBeInTheDocument();
  });
});
