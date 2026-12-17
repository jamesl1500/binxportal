import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/invoices/actions", () => ({ updateBillingSettingsAction: vi.fn() }));

import { updateBillingSettingsAction } from "@/app/(app)/invoices/actions";
import BillingSettingsForm from "./BillingSettingsForm";

const mocked = vi.mocked(updateBillingSettingsAction);

const settings = {
  legal_name: "Studio LLC",
  address: "1 Main St",
  tax_id: "TX1",
  contact_email: "b@studio.test",
  currency: "USD",
  invoice_prefix: "INV-",
  next_invoice_number: 5,
  number_padding: 4,
  default_due_days: 14,
  default_tax_rate_percent: "0",
  payment_instructions: "Bank transfer",
  default_notes: "Thanks",
} as never;

beforeEach(() => {
  vi.clearAllMocks();
  mocked.mockResolvedValue({} as never);
});

describe("BillingSettingsForm", () => {
  it("shows a read-only summary for a non-manager", () => {
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage={false} />);
    expect(screen.getByText(/only an owner or admin/i)).toBeInTheDocument();
    expect(screen.getByText("INV-0005")).toBeInTheDocument();
    expect(screen.getByText(/Net 14 days · 0% tax/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
  });

  it("prefills the editable form for a manager", () => {
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    expect(screen.getByLabelText("Billing name")).toHaveValue("Studio LLC");
    expect(screen.getByLabelText("Next number")).toHaveValue(5);
  });

  it("saves a normalised payload and confirms", async () => {
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));
    expect(mocked).toHaveBeenCalledWith(
      "a1",
      expect.objectContaining({ currency: "USD", nextInvoiceNumber: 5, defaultTaxRatePercent: "0" }),
    );
    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
  });

  it("blocks an invalid currency code", async () => {
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    const currency = screen.getByLabelText("Currency");
    await userEvent.clear(currency);
    await userEvent.type(currency, "US");
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));
    expect(await screen.findByText("3-letter currency code")).toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });

  it("surfaces a server error", async () => {
    mocked.mockResolvedValueOnce({ error: "Not permitted" } as never);
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));
    expect(await screen.findByText("Not permitted")).toBeInTheDocument();
  });

  it("flags negative values beside their fields and doesn't send them", async () => {
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    const terms = screen.getByLabelText("Payment terms (days)");
    await userEvent.clear(terms);
    await userEvent.type(terms, "-5");
    const tax = screen.getByLabelText("Default tax rate (%)");
    await userEvent.clear(tax);
    await userEvent.type(tax, "-2");
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));

    expect(await screen.findByText("Payment terms can't be less than 0")).toBeInTheDocument();
    expect(screen.getByText("Tax rate can't be negative")).toBeInTheDocument();
    expect(terms).toHaveAttribute("aria-invalid", "true");
    expect(terms).toHaveAccessibleDescription("Payment terms can't be less than 0");
    expect(screen.getByRole("alert")).toHaveTextContent(/see the highlighted fields/i);
    expect(mocked).not.toHaveBeenCalled();
  });

  it("flags an emptied number field instead of saying nothing", async () => {
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    await userEvent.clear(screen.getByLabelText("Next number"));
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));
    expect(await screen.findByText("Enter a number")).toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });

  it("puts binx-api's field errors beside the matching fields", async () => {
    mocked.mockResolvedValueOnce({
      error: "Some settings need fixing. See the highlighted fields.",
      fieldErrors: { contact_email: "value is not a valid email address" },
    } as never);
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));

    expect(await screen.findByText("value is not a valid email address")).toBeInTheDocument();
    expect(screen.getByLabelText("Billing email")).toHaveAttribute("aria-invalid", "true");
  });

  it("keeps what was typed and offers Retry when the save request itself fails", async () => {
    mocked.mockRejectedValueOnce(new Error("Failed to fetch"));
    render(<BillingSettingsForm agencyId="a1" settings={settings} canManage />);
    const name = screen.getByLabelText("Billing name");
    await userEvent.clear(name);
    await userEvent.type(name, "New Studio LLC");
    await userEvent.click(screen.getByRole("button", { name: "Save billing settings" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/your changes are still here/i);
    expect(name).toHaveValue("New Studio LLC");

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocked).toHaveBeenCalledTimes(2);
    expect(mocked).toHaveBeenLastCalledWith("a1", expect.objectContaining({ legalName: "New Studio LLC" }));
    expect(await screen.findByText("Billing settings saved.")).toBeInTheDocument();
  });
});
