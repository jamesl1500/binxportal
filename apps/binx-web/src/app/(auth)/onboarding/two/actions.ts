/**
 * actions.ts - Onboarding
 *
 * Creates the user's agency, makes it the "current" one, and opens the
 * dashboard. Someone who picked a paid plan on the pricing page gets that
 * plan's card-free trial started for them.
 *
 * @module apps/binx-web/src/app/(auth)/onboarding/two/actions.ts
 * @author Binx Portal
 */
"use server";

import { queueAnalyticsEvent } from "@/lib/analytics-server";
import { redirect } from "next/navigation";

import { AuthApiError } from "@/lib/auth";
import {
  acceptMyAgencyInvitation,
  createAgency,
  setCurrentAgencyId,
} from "@/lib/agencies";
import { startPlanTrial } from "@/lib/billing";

export interface CreateAgencyActionResult {
  error?: string;
}

const TRIAL_PLANS = ["starter", "pro", "scale"];

export async function createAgencyAction(
  name: string,
  planIntent?: string,
): Promise<CreateAgencyActionResult> {
  try {
    const agency = await createAgency(name);
    await setCurrentAgencyId(agency.id);
    await queueAnalyticsEvent("onboarding_complete");
    if (planIntent && TRIAL_PLANS.includes(planIntent)) {
      // The agency exists either way; the trial can be started from
      // Settings → Plan if this fails.
      await startPlanTrial(agency.id, planIntent)
        .then(() => queueAnalyticsEvent("trial_start", { plan: planIntent }))
        .catch(() => {});
    }
  } catch (error) {
    if (error instanceof AuthApiError) {
      return { error: error.message };
    }
    return { error: "Unable to create your agency" };
  }

  redirect("/dashboard");
}

export interface JoinAgencyActionResult {
  error?: string;
}

/** Joins an agency the person was invited to, from onboarding. */
export async function joinInvitedAgencyAction(
  invitationId: string,
): Promise<JoinAgencyActionResult> {
  let agencyId: string;
  try {
    agencyId = (await acceptMyAgencyInvitation(invitationId)).id;
  } catch (error) {
    if (error instanceof AuthApiError) {
      return { error: error.message };
    }
    return { error: "Unable to join that agency" };
  }

  await setCurrentAgencyId(agencyId);
  redirect("/dashboard");
}
