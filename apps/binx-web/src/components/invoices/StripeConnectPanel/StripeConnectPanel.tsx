/**
 * StripeConnectPanel.tsx
 *
 * Stripe Connect onboarding status for client-invoice payments. Not
 * connected -> "Connect Stripe"; pending (started but not yet chargeable) ->
 * "Continue onboarding" (always mints a fresh Account Link — Stripe's expire
 * in minutes); active -> a connected badge with the onboarded-since date.
 * Stripe takes up to a few minutes to approve an account after the form is
 * submitted, so just after coming back the panel says so and keeps checking.
 * Read-only for anyone who isn't an owner/admin.
 *
 * @module apps/binx-web/src/components/invoices/StripeConnectPanel/StripeConnectPanel.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleAlert, Clock } from "lucide-react";
import { toast } from "sonner";

import { startStripeConnectOnboardingAction } from "@/app/(app)/invoices/actions";
import type {
  StripeConnectReturnTo,
  StripeConnectStatus,
} from "@/lib/invoicing";
import { PLATFORM_FEE_LABEL } from "@/lib/payment-fees";

import styles from "./StripeConnectPanel.module.scss";

const POLL_INTERVAL_MS = 5_000;
/** Five minutes: approval was seen to take over two in test mode. */
const POLL_LIMIT = 60;

interface StripeConnectPanelProps {
  agencyId: string;
  status: StripeConnectStatus;
  canManage: boolean;
  /** The page Stripe comes back to. Defaults to Settings → Invoicing. */
  returnTo?: StripeConnectReturnTo;
  /** True when the browser has just come back from Stripe. */
  justReturned?: boolean;
}

/** Who started this agency's account. Older accounts didn't record it. */
const StartedBy = ({ status }: { status: StripeConnectStatus }) =>
  status.created_by_name ? (
    <p className={styles.detail}>
      Set up by {status.created_by_name}
      {status.created_at
        ? ` on ${new Date(status.created_at).toLocaleDateString()}`
        : ""}
      .
    </p>
  ) : null;

/** The same line in every state, so the cost is clear before connecting. */
const FeeNote = () => (
  <p className={styles.detail}>
    Stripe takes its processing fee from each online payment. Binx keeps{" "}
    {PLATFORM_FEE_LABEL} on the Free plan and nothing on paid plans. Your client
    pays the invoice amount, and payments you record by hand are free.
  </p>
);

const StripeConnectPanel = ({
  agencyId,
  status,
  canManage,
  returnTo = "settings",
  justReturned = false,
}: StripeConnectPanelProps) => {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [gaveUp, setGaveUp] = useState(false);
  const waiting =
    justReturned && status.connected && !status.charges_enabled && !gaveUp;

  // Each refresh re-reads the status, which asks Stripe while it's pending.
  useEffect(() => {
    if (!waiting) return;
    let checks = 0;
    const timer = setInterval(() => {
      checks += 1;
      if (checks > POLL_LIMIT) {
        setGaveUp(true);
        return;
      }
      router.refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [waiting, router]);

  const handleConnect = () => {
    startTransition(async () => {
      const result = await startStripeConnectOnboardingAction(
        agencyId,
        returnTo,
      );
      if (result.error || !result.redirectUrl) {
        toast.error(result.error ?? "Unable to start Stripe onboarding");
        return;
      }
      window.location.assign(result.redirectUrl);
    });
  };

  if (status.charges_enabled) {
    return (
      <div className={styles.panel} data-state="connected">
        <p className={styles.statusLine}>
          <CheckCircle2 aria-hidden="true" className={styles.iconConnected} />
          Connected — clients can pay invoices online.
        </p>
        {status.onboarded_at && (
          <p className={styles.detail}>
            Connected since {new Date(status.onboarded_at).toLocaleDateString()}
            .
          </p>
        )}
        <StartedBy status={status} />
        <FeeNote />
        {canManage && (
          <p className={styles.detail}>
            <Link href="/settings/payouts">See your balance and payouts →</Link>
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={styles.panel}
      data-state={status.connected ? "pending" : "disconnected"}
    >
      {waiting ? (
        <>
          <p className={styles.statusLine} role="status">
            <Clock aria-hidden="true" className={styles.iconPending} />
            Waiting for Stripe to approve your account…
          </p>
          <p className={styles.detail}>
            This usually takes a few minutes, and this page updates on its own.
            If you left Stripe before submitting, continue below.
          </p>
        </>
      ) : (
        <p className={styles.statusLine}>
          <CircleAlert aria-hidden="true" className={styles.iconPending} />
          {status.connected
            ? "Onboarding incomplete — clients can't pay online yet."
            : "Not connected to Stripe."}
        </p>
      )}
      <StartedBy status={status} />
      {canManage ? (
        <button
          type="button"
          className={styles.connectButton}
          onClick={handleConnect}
          disabled={isPending}
        >
          {isPending
            ? "Redirecting…"
            : status.connected
              ? "Continue onboarding"
              : "Connect Stripe"}
        </button>
      ) : (
        <p className={styles.detail}>
          An owner or admin needs to connect Stripe before clients can pay
          online.
        </p>
      )}
      <FeeNote />
    </div>
  );
};

export default StripeConnectPanel;
