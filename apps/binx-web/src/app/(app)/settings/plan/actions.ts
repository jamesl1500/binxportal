/**
 * actions.ts - Agency Settings · Plan
 *
 * Server actions for the Plan page. `changePlanAction` is the original
 * direct-switch mutation — binx-api only accepts it now for an agency that's
 * never had a Stripe subscription (see billing/service.py::change_plan's
 * guard), so it's effectively the no-Stripe-configured dev/local path.
 * `startPlanCheckoutAction`/`openBillingPortalAction` are the real ones:
 * they return a Stripe-hosted URL for the browser to navigate to.
 *
 * @module apps/binx-web/src/app/(app)/settings/plan/actions.ts
 * @author Binx Portal
 */
"use server";

import { queueAnalyticsEvent } from "@/lib/analytics-server";
import { refresh, revalidatePath } from "next/cache";

import { AuthApiError } from "@/lib/auth";
import {
  type Subscription,
  changePlan,
  createBillingPortalSession,
  createPlanCheckout,
  startPlanTrial,
} from "@/lib/billing";

export interface ChangePlanActionResult {
  error?: string;
  subscription?: Subscription;
}

export async function changePlanAction(
  agencyId: string,
  plan: string,
): Promise<ChangePlanActionResult> {
  try {
    const subscription = await changePlan(agencyId, plan);
    revalidatePath("/settings/plan");
    return { subscription };
  } catch (error) {
    return {
      error:
        error instanceof AuthApiError
          ? error.message
          : "Unable to change the plan",
    };
  }
}

export async function startPlanTrialAction(
  agencyId: string,
  plan: string,
): Promise<ChangePlanActionResult> {
  try {
    const subscription = await startPlanTrial(agencyId, plan);
    revalidatePath("/settings/plan");
    return { subscription };
  } catch (error) {
    return {
      error:
        error instanceof AuthApiError
          ? error.message
          : "Unable to start the trial",
    };
  }
}

/** Re-reads the plan page. The plan switches on when Stripe's webhook lands,
 * which can be a few seconds after the browser is back from paying. */
export async function refreshPlanAction(): Promise<void> {
  refresh();
}

export interface RedirectActionResult {
  error?: string;
  redirectUrl?: string;
}

export async function startPlanCheckoutAction(
  agencyId: string,
  plan: string,
  returnTo?: string,
): Promise<RedirectActionResult> {
  try {
    const redirectUrl = await createPlanCheckout(agencyId, plan, returnTo);
    await queueAnalyticsEvent("begin_checkout", { plan });
    return { redirectUrl };
  } catch (error) {
    return {
      error:
        error instanceof AuthApiError
          ? error.message
          : "Unable to start checkout",
    };
  }
}

export async function openBillingPortalAction(
  agencyId: string,
  targetPlan?: string,
): Promise<RedirectActionResult> {
  try {
    const redirectUrl = await createBillingPortalSession(agencyId, targetPlan);
    return { redirectUrl };
  } catch (error) {
    return {
      error:
        error instanceof AuthApiError
          ? error.message
          : "Unable to open the billing portal",
    };
  }
}
