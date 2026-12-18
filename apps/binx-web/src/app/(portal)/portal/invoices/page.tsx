/**
 * page.tsx - Portal Invoices
 *
 * The client's invoices (drafts are never shown — binx-api filters them):
 * what's outstanding, what's overdue and what's been paid to date, then
 * the filterable list (see PortalInvoiceList).
 *
 * @module apps/binx-web/src/app/(portal)/portal/invoices/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { AlertTriangle, CheckCircle2, Wallet } from "lucide-react";

import { formatMoneyCents } from "@/lib/money";
import { getPortalContext, getPortalInvoices } from "@/lib/portal";
import { isUnpaid } from "@/lib/portal-insights";
import PortalInvoiceList from "@/components/portal/PortalInvoiceList/PortalInvoiceList";
import PortalPageHeader from "@/components/portal/PortalPageHeader/PortalPageHeader";
import PortalStatTiles, {
  type PortalStat,
} from "@/components/portal/PortalStatTiles/PortalStatTiles";
import PageEnter from "@/components/ui/PageEnter/PageEnter";

import styles from "../page.module.scss";

export const metadata: Metadata = { title: "Invoices" };

const PortalInvoicesPage = async () => {
  const [invoices, context] = await Promise.all([
    getPortalInvoices(),
    getPortalContext(),
  ]);
  // Only promise card payment where the agency can take it; otherwise the
  // invoice page itself explains who to contact.
  const payHint = context?.agency.stripe_charges_enabled
    ? " Open one to pay securely by card."
    : "";
  const currency = invoices[0]?.currency ?? "USD";
  const unpaid = invoices.filter(isUnpaid);
  const overdue = unpaid.filter(
    (invoice) => invoice.display_status === "overdue",
  );
  const sum = (
    list: typeof invoices,
    pick: (invoice: (typeof invoices)[number]) => number,
  ) => list.reduce((total, invoice) => total + pick(invoice), 0);

  const outstanding = sum(unpaid, (invoice) => invoice.amount_due_cents);
  // Invoices with money received (a voided one doesn't count).
  const withPayments = invoices.filter(
    (invoice) => invoice.amount_paid_cents > 0,
  );
  const stats: PortalStat[] = [
    {
      label: "Outstanding",
      value: formatMoneyCents(outstanding, currency),
      hint: `${unpaid.length} unpaid`,
      icon: Wallet,
      tone: outstanding > 0 ? "warn" : "positive",
    },
    {
      label: "Overdue",
      value: formatMoneyCents(
        sum(overdue, (invoice) => invoice.amount_due_cents),
        currency,
      ),
      hint: overdue.length > 0 ? `${overdue.length} past due` : "Nothing late",
      icon: AlertTriangle,
      tone: overdue.length > 0 ? "warn" : "default",
    },
    {
      label: "Paid to date",
      value: formatMoneyCents(
        sum(invoices, (invoice) => invoice.amount_paid_cents),
        currency,
      ),
      hint:
        withPayments.length > 0
          ? `Across ${withPayments.length} invoice${withPayments.length === 1 ? "" : "s"}`
          : "Nothing paid yet",
      icon: CheckCircle2,
      tone: "positive",
    },
  ];

  return (
    <PageEnter>
      <div className={styles.page}>
        <PortalPageHeader
          eyebrow="Billing"
          title="Invoices"
          subtitle={
            unpaid.length > 0
              ? `${formatMoneyCents(outstanding, currency)} outstanding across ${unpaid.length} ${unpaid.length === 1 ? "invoice" : "invoices"}.${payHint}`
              : "You're all paid up — thank you!"
          }
        />

        {invoices.length === 0 ? (
          <p className={styles.empty}>No invoices yet.</p>
        ) : (
          <>
            <PortalStatTiles stats={stats} />
            <PortalInvoiceList invoices={invoices} />
          </>
        )}
      </div>
    </PageEnter>
  );
};

export default PortalInvoicesPage;
