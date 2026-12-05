/**
 * page.tsx - Onboarding
 *
 * The only onboarding step: name your agency, then straight to the dashboard.
 * Everything else (plan, imports, online payments) is offered there, when it's
 * useful — see components/dashboard/SetupChecklist. Someone who already has an
 * agency gets a way forward instead of the form, because submitting it again
 * would create a duplicate.
 *
 * @module apps/binx-web/src/app/(auth)/onboarding/two/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";

import AgencyForm from "@/components/forms/onboarding/AgencyForm/AgencyForm";
import { getCurrentAgencyContext } from "@/lib/agencies";

import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Create your agency" };

const OnboardingPage = async () => {
  const { currentAgency } = await getCurrentAgencyContext();

  if (currentAgency) {
    return (
      <div>
        <header className={styles.header}>
          <h1 className={styles.title}>You&apos;re set up</h1>
          <p className={styles.subtitle}>
            You&apos;re already in {currentAgency.name}. You can rename it any
            time in Settings.
          </p>
        </header>

        <div className={styles.actions}>
          <Link href="/dashboard" className={styles.continue}>
            Continue with {currentAgency.name}
          </Link>
          <Link href="/agencies/new" className={styles.secondary}>
            Create another agency
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <header className={styles.header}>
        <span className={styles.eyebrow}>One quick step</span>
        <h1 className={styles.title}>Name your agency</h1>
        <p className={styles.subtitle}>
          That&apos;s all we need to open your workspace. You can add clients,
          teammates and online payments whenever you&apos;re ready.
        </p>
      </header>

      <AgencyForm />
    </div>
  );
};

export default OnboardingPage;
