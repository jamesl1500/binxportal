/**
 * page.tsx - Portal account
 *
 * Where a client contact changes the email and password they sign in with,
 * and sees recent activity on their login. The same forms as the staff
 * app's Account · Security page, which clients can't open.
 *
 * @module apps/binx-web/src/app/(portal)/portal/account/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getMyActivity } from "@/lib/activity";
import { getCurrentUser } from "@/lib/auth";
import { getPortalPreviewState } from "@/lib/portal-preview";
import SecurityActivityList from "@/components/account/SecurityActivityList/SecurityActivityList";
import ChangeEmailForm from "@/components/forms/account/ChangeEmailForm/ChangeEmailForm";
import ChangePasswordForm from "@/components/forms/account/ChangePasswordForm/ChangePasswordForm";
import PortalPageHeader from "@/components/portal/PortalPageHeader/PortalPageHeader";

import sharedStyles from "../page.module.scss";

export const metadata: Metadata = { title: "Your account" };

const PortalAccountPage = async () => {
  // In a staff preview these forms would change the staff member's own login.
  if ((await getPortalPreviewState()) !== null) redirect("/portal");

  const [user, activity] = await Promise.all([
    getCurrentUser(),
    getMyActivity({ limit: 10 }).catch(() => ({ items: [], has_more: false })),
  ]);
  if (!user) redirect("/portal/login");

  return (
    <div className={sharedStyles.page}>
      <PortalPageHeader
        eyebrow="Account"
        title="Your account"
        subtitle="The email and password you use to sign in."
      />

      <section className={sharedStyles.card} aria-labelledby="account-email">
        <h2 id="account-email" className={sharedStyles.sectionTitle}>
          Email
        </h2>
        <ChangeEmailForm currentEmail={user.email} />
      </section>

      <section className={sharedStyles.card} aria-labelledby="account-password">
        <h2 id="account-password" className={sharedStyles.sectionTitle}>
          Password
        </h2>
        <ChangePasswordForm />
      </section>

      <section className={sharedStyles.card} aria-labelledby="account-activity">
        <h2 id="account-activity" className={sharedStyles.sectionTitle}>
          Recent security activity
        </h2>
        <SecurityActivityList initialPage={activity} />
      </section>
    </div>
  );
};

export default PortalAccountPage;
