import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/invoices/actions", () => ({ addInvoicePaymentAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { addInvoicePaymentAction } from "@/app/(app)/invoices/actions";
import type { InvoiceDetail } from "@/lib/invoicing";

import RecordPaymentDialog from "./RecordPaymentDialog";

const mockedAdd = vi.mocked(addInvoicePaymentAction);

const invoice = {
  id: "inv-1",
  number: "INV-0001",
  currency: "USD",
  amount_due_cents: 285000,
} as InvoiceDetail;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RecordPaymentDialog", () => {
  it("prefills the amount to the outstanding balance and submits", async () => {
    mockedAdd.mockResolvedValueOnce({ invoice });
    const user = userEvent.setup();
    render(<RecordPaymentDialog agencyId="a1" invoice={invoice} open onOpenChange={vi.fn()} />);

    expect(screen.getByLabelText("Amount")).toHaveValue(2850);

    await user.selectOptions(screen.getByLabelText("Method"), "check");
    await user.type(screen.getByLabelText("Reference (optional)"), "1042");
    await user.click(screen.getByRole("button", { name: /record payment/i }));

    expect(mockedAdd).toHaveBeenCalledWith(
      "a1",
      "inv-1",
      expect.objectContaining({ amountCents: 285000, method: "check", reference: "1042" }),
    );
  });

  it("reopens prefilled with the new balance, not the last payment", async () => {
    mockedAdd.mockResolvedValueOnce({ invoice });
    const user = userEvent.setup();
    const { rerender } = render(
      <RecordPaymentDialog agencyId="a1" invoice={invoice} open onOpenChange={vi.fn()} />,
    );
    await user.clear(screen.getByLabelText("Amount"));
    await user.type(screen.getByLabelText("Amount"), "1000");
    await user.selectOptions(screen.getByLabelText("Method"), "check");
    await user.type(screen.getByLabelText("Reference (optional)"), "1042");
    await user.click(screen.getByRole("button", { name: /record payment/i }));

    // The page re-renders with the new balance; the dialog closes, then opens again.
    const afterPayment = { ...invoice, amount_due_cents: 185000 };
    rerender(<RecordPaymentDialog agencyId="a1" invoice={afterPayment} open={false} onOpenChange={vi.fn()} />);
    rerender(<RecordPaymentDialog agencyId="a1" invoice={afterPayment} open onOpenChange={vi.fn()} />);

    expect(screen.getByLabelText("Amount")).toHaveValue(1850);
    expect(screen.getByLabelText("Method")).toHaveValue("bank_transfer");
    expect(screen.getByLabelText("Reference (optional)")).toHaveValue("");
  });
});
