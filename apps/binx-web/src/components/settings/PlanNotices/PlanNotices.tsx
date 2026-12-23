/**
 * PlanNotices.tsx
 *
 * What an owner needs to know about their subscription, above the plan page:
 * a payment that failed, a plan that is due to end, and, on the way back from
 * Stripe Checkout, whether the plan they just bought is on yet.
 *
 * The plan follows Stripe's webhook, which can land after the browser does,
 * so a fresh purchase re-reads the page a few times until it shows up.
 *
 * @module apps/binx-web/src/components/settings/PlanNotices/PlanNotices.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";

import {
  openBillingPortalAction,
  refreshPlanAction,
} from "@/app/(app)/settings/plan/actions";

import styles from "./PlanNotices.module.scss";

interface PlanNoticesProps {
  agencyId: string;
  agencyName: string;
  /** The plan being paid for, not one on trial. */
  planName: string;
  status: string;
  hasSubscription: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd?: string | null;
  returnedFromCheckout: boolean;
}

const CHECK_EVERY_MS = 2_500;
const MAX_CHECKS = 12;

/** UTC, so the server and the browser always print the same day. */
const formatDay = (isoDate: string): string =>
  new Date(isoDate).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

const PlanNotices = ({
  agencyId,
  agencyName,
  planName,
  status,
  hasSubscription,
  cancelAtPeriodEnd,
  currentPeriodEnd,
  returnedFromCheckout,
}: PlanNoticesProps) => {
  const pathname = usePathname();
  // Kept in state because the query string is dropped below.
  const [justPaid] = useState(returnedFromCheckout);
  const [checks, setChecks] = useState(0);
  const [isPending, startTransition] = useTransition();

  // Drop ?checkout=success so a reload or a bookmark doesn't replay it.
  useEffect(() => {
    if (returnedFromCheckout) window.history.replaceState(null, "", pathname);
  }, [returnedFromCheckout, pathname]);

  const waiting = justPaid && !hasSubscription;
  useEffect(() => {
    if (!waiting || checks >= MAX_CHECKS) return;
    const timer = setTimeout(() => {
      // A check that fails (offline, say) is simply one of the tries.
      void refreshPlanAction()
        .catch(() => undefined)
        .then(() => setChecks((count) => count + 1));
    }, CHECK_EVERY_MS);
    return () => clearTimeout(timer);
  }, [waiting, checks]);

  const openBilling = () => {
    startTransition(async () => {
      const result = await openBillingPortalAction(agencyId);
      if (result.error || !result.redirectUrl) {
        toast.error(result.error ?? "Something went wrong");
        return;
      }
      window.location.assign(result.redirectUrl);
    });
  };

  const paymentFailed =
    hasSubscription && (status === "past_due" || status === "unpaid");
  const ending = hasSubscription && cancelAtPeriodEnd;

  return (
    <>
      {justPaid && !paymentFailed && !ending && (
        <div className={styles.notice} role="status">
          <p>
            {hasSubscription ? (
              <>
                You&apos;re on the <strong>{planName}</strong> plan. Thanks for
                subscribing!
              </>
            ) : checks < MAX_CHECKS ? (
              "Thanks for subscribing! Your plan is switching on…"
            ) : (
              "Your plan is taking longer than usual to switch on. Reload this page in a few minutes, and contact us if it still hasn't changed. There's no need to pay again."
            )}
          </p>
        </div>
      )}
      {paymentFailed && (
        <div className={styles.notice} data-tone="danger" role="alert">
          <p>
            <strong>Your last payment didn&apos;t go through.</strong> Update
            your payment method to keep the {planName} plan.
          </p>
          <button
            type="button"
            className={styles.action}
            onClick={openBilling}
            disabled={isPending}
          >
            {isPending ? "Redirecting…" : "Update payment method"}
          </button>
        </div>
      )}
      {ending && (
        <div className={styles.notice} role="status">
          <p>
            <strong>
              Your {planName} plan ends
              {currentPeriodEnd
                ? ` on ${formatDay(currentPeriodEnd)}`
                : " when the current billing period is over"}
              .
            </strong>{" "}
            {agencyName} moves to the Free plan after that.
          </p>
          <button
            type="button"
            className={styles.action}
            onClick={openBilling}
            disabled={isPending}
          >
            {isPending ? "Redirecting…" : "Keep my plan"}
          </button>
        </div>
      )}
    </>
  );
};

export default PlanNotices;
