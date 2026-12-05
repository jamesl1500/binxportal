/**
 * plan-intent.ts
 *
 * The localStorage key carrying which plan a visitor clicked on the
 * marketing pricing page, from `/auth/signup?plan=pro` through signup and
 * email verification to onboarding, where AgencyForm reads and clears it so
 * that plan's card-free trial starts with the new agency. Same-browser, best-effort only:
 * Server Components can't set cookies outside a Server Action/Route
 * Handler, and this only needs to survive until the user reaches onboarding
 * in the same browser.
 *
 * @module apps/binx-web/src/lib/plan-intent.ts
 * @author Binx Portal
 */
export const PLAN_INTENT_STORAGE_KEY = "binx_plan_intent";

/** Reads the stored plan once, clearing it. */
export function takePlanIntent(): string | undefined {
  try {
    const plan = window.localStorage.getItem(PLAN_INTENT_STORAGE_KEY);
    window.localStorage.removeItem(PLAN_INTENT_STORAGE_KEY);
    return plan ?? undefined;
  } catch {
    // A locked-down browser can throw; they simply start on Free.
    return undefined;
  }
}
