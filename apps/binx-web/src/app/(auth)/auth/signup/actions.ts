/**
 * actions.ts - Signup
 *
 * This file defines the server action for user signup in the Binx Web application.
 * It handles the account creation process by sending a POST request to the internal
 * signup API route and returning any error or success messages.
 *
 * @module apps/binx-web/src/app/(auth)/auth/signup/actions.ts
 * @author Binx Portal
 * @function signupAction - Server action for user signup.
 */

"use server";

import { queueAnalyticsEvent } from "@/lib/analytics-server";
import axios from "axios";

import { getInternalBaseUrl, recordSignupView } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip";

/**
 * SignupActionResult
 *
 * Represents the result of the signup action, including any error or success messages.
 *
 * @interface SignupActionResult
 */
export interface SignupActionResult {
  error?: string;
  message?: string;
}

/**
 * Counts one view of the signup page for the funnel report. Never throws:
 * analytics must not get in the way of signing up.
 */
export async function recordSignupViewAction(source?: string): Promise<void> {
  try {
    await recordSignupView(source, await clientIpHeaders());
  } catch {
    // Not worth surfacing.
  }
}

export async function signupAction(
  email: string,
  fullName: string,
  password: string,
  portalInviteToken?: string,
  signupSource?: string,
): Promise<SignupActionResult> {
  const baseUrl = await getInternalBaseUrl();

  try {
    const response = await axios.post(
      `${baseUrl}/api/auth/signup`,
      {
        email,
        fullName,
        password,
        portalInviteToken,
        signupSource,
      },
      { headers: await clientIpHeaders() },
    );
    if (!portalInviteToken) await queueAnalyticsEvent("sign_up", { method: "email" });
    return {
      message:
        response.data?.message ??
        "Account created. Check your email to verify your address.",
    };
  } catch (error) {
    await queueAnalyticsEvent("sign_up_error");
    if (axios.isAxiosError(error) && error.response) {
      return {
        error:
          (error.response.data as { message?: string })?.message ??
          "Unable to create account",
      };
    }
    return { error: "Unable to create account" };
  }
}
