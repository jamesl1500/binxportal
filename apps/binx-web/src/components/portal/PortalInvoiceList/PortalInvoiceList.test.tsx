import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { PortalInvoice } from "@/lib/portal";

import PortalInvoiceList from "./PortalInvoiceList";

function invoice(overrides: Partial<PortalInvoice>): PortalInvoice {
  return {
    id: "inv-1",
    agency_id: "a",
    client_id: "c",
    client_name: "Lumen Optics",
    number: "INV-0001",
    status: "sent",
    display_status: "sent",
    currency: "USD",
    issue_date: "2026-12-18",
    due_date: "2099-01-01",
    subtotal_cents: 10000,
    discount_cents: 0,
    tax_cents: 0,
    total_cents: 10000,
    amount_paid_cents: 0,
    amount_due_cents: 10000,
    project_id: null,
    project_name: null,
    created_at: "2026-12-18T00:00:00Z",
    ...overrides,
  };
}

const invoices = [
  invoice({ id: "owed", number: "INV-0001" }),
  invoice({
    id: "paid",
    number: "INV-0002",
    status: "paid",
    display_status: "paid",
    amount_paid_cents: 10000,
    amount_due_cents: 0,
  }),
  invoice({ id: "void", number: "INV-0003", status: "void", display_status: "void", amount_due_cents: 0 }),
];

describe("PortalInvoiceList", () => {
  it("counts a voided invoice as neither unpaid nor paid", () => {
    render(<PortalInvoiceList invoices={invoices} />);
    expect(screen.getByRole("button", { name: /^All\s*3$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Unpaid\s*1$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Paid\s*1$/ })).toBeInTheDocument();
  });

  it("the Paid filter lists only paid invoices", async () => {
    render(<PortalInvoiceList invoices={invoices} />);
    await userEvent.click(screen.getByRole("button", { name: /^Paid/ }));
    expect(screen.getByRole("link", { name: /INV-0002/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /INV-0003/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /INV-0001/ })).toBeNull();
  });
});

it("says a payment is processing instead of when it's due", () => {
  render(<PortalInvoiceList invoices={[invoice({ payment_processing_since: "2026-12-18T00:00:00Z" })]} />);
  expect(screen.getByRole("link", { name: /INV-0001/ })).toHaveTextContent("Payment processing");
});
