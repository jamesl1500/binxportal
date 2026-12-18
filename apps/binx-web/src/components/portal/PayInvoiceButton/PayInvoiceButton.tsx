/**
 * PayInvoiceButton.tsx
 *
 * The client-portal "Pay now" control. Shown only while an invoice still has
 * a balance. Redirects to a real Stripe Checkout Session on the agency's own
 * connected account; the invoice page's CheckoutResult shows the outcome on
 * the way back. If checkout can't even start, the reason is shown in the
 * same PaymentResultDialog rather than a passing toast. When the agency hasn't finished Stripe Connect
 * onboarding yet (`stripeReady={false}`), the button is disabled with an
 * explanatory note instead of silently pretending to work. While an earlier
 * payment is still clearing (`processing`), a notice replaces the button, so
 * nobody pays twice.
 *
 * @module apps/binx-web/src/components/portal/PayInvoiceButton/PayInvoiceButton.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";

import { payInvoiceAction } from "@/app/(portal)/portal/invoices/actions";
import { formatMoneyCents } from "@/lib/money";
import PaymentResultDialog from "@/components/portal/PaymentResultDialog/PaymentResultDialog";
import { usePreviewLock } from "@/components/portal/PortalPreview/PortalPreviewProvider";

import styles from "./PayInvoiceButton.module.scss";

interface PayInvoiceButtonProps {
  invoiceId: string;
  invoiceNumber: string;
  amountDueCents: number;
  currency: string;
  agencyName: string;
  stripeReady: boolean;
  /** An earlier online payment (e.g. a bank debit) hasn't cleared yet. */
  processing?: boolean;
}

const PayInvoiceButton = ({
  invoiceId,
  invoiceNumber,
  amountDueCents,
  currency,
  agencyName,
  stripeReady,
  processing = false,
}: PayInvoiceButtonProps) => {
  // A staff "View portal as client" preview: look, don't act.
  const previewLock = usePreviewLock();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const handlePay = () => {
    startTransition(async () => {
      const result = await payInvoiceAction(invoiceId);
      if (result.error || !result.checkoutUrl) {
        setError(
          result.error ?? "We couldn't open Stripe Checkout. Please try again.",
        );
        return;
      }
      window.location.assign(result.checkoutUrl);
    });
  };

  if (processing) {
    return (
      <div className={styles.processing} role="status">
        <p className={styles.processingTitle}>Payment processing</p>
        <p className={styles.processingText}>
          Your payment has been submitted. Bank payments can take a few business
          days to clear, so there&apos;s nothing else to do. We&apos;ll email
          you if it doesn&apos;t go through.
        </p>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={styles.button}
        onClick={handlePay}
        disabled={previewLock.locked || isPending || !stripeReady}
        aria-disabled={previewLock.locked || !stripeReady}
        title={previewLock.reason}
      >
        {isPending
          ? "Redirecting…"
          : `Pay ${formatMoneyCents(amountDueCents, currency)} now`}
      </button>
      <PaymentResultDialog
        state={error ? "error" : null}
        invoiceNumber={invoiceNumber}
        agencyName={agencyName}
        message={error ?? undefined}
        onClose={() => setError(null)}
        onRetry={() => {
          setError(null);
          handlePay();
        }}
      />
      {!stripeReady && (
        <p className={styles.note}>
          Online payment isn&apos;t set up yet — contact {agencyName} to arrange
          payment.
        </p>
      )}
    </div>
  );
};

export default PayInvoiceButton;
