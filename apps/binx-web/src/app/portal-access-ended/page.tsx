/**
 * page.tsx - Portal access ended
 *
 * Where a former client contact lands: the agency removed them, or deleted
 * the client they belonged to. Says so, instead of offering "Name your
 * agency" as if they were a new Binx customer. Still links there, because
 * they may be one now, or have been invited to join a team.
 *
 * @module apps/binx-web/src/app/portal-access-ended/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { portalLogoutAction } from "@/app/(app)/actions";
import { getCurrentUser } from "@/lib/auth";
import { resolveHome } from "@/lib/portal";

import styles from "../portal-unavailable/page.module.scss";

export const metadata: Metadata = {
  title: "Portal access ended · Binx",
  robots: { index: false, follow: false },
};

const PortalAccessEndedPage = async () => {
  const user = await getCurrentUser();
  if (!user) redirect("/portal/login");
  // Invited back, or on a team by now: this page no longer applies.
  const home = await resolveHome();
  if (home !== "/portal-access-ended") redirect(home);

  return (
    <main className={styles.root}>
      <div className={styles.card}>
        <h1 className={styles.title}>Your portal access has ended</h1>
        <p className={styles.text}>
          <strong>{user.email}</strong> no longer has access to a client portal.
          If you think that&apos;s a mistake, or need a file or an invoice, please
          contact the agency directly. They can invite you again.
        </p>
        <div className={styles.actions}>
          <form action={portalLogoutAction}>
            <button type="submit" className={styles.primary}>
              Sign out
            </button>
          </form>
          <Link href="/onboarding/two" className={styles.secondary}>
            Join or start an agency
          </Link>
        </div>
      </div>
    </main>
  );
};

export default PortalAccessEndedPage;
