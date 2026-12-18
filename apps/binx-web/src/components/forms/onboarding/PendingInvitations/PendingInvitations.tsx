/**
 * PendingInvitations.tsx
 *
 * Onboarding's answer to "was I invited?": each pending invitation to the
 * signed-in person's email, with a button to join that agency. Shown above
 * "Name your agency", so a teammate who signed up without the emailed link
 * (or lost it while verifying) joins their team instead of creating an
 * empty agency of their own.
 *
 * @module apps/binx-web/src/components/forms/onboarding/PendingInvitations/PendingInvitations.tsx
 */
"use client";

import { useState, useTransition } from "react";

import { joinInvitedAgencyAction } from "@/app/(auth)/onboarding/two/actions";
import type { MyAgencyInvitation } from "@/lib/agencies";

import styles from "./PendingInvitations.module.scss";

const PendingInvitations = ({ invitations }: { invitations: MyAgencyInvitation[] }) => {
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const join = (invitationId: string) => {
    setError(null);
    setJoiningId(invitationId);
    startTransition(async () => {
      const result = await joinInvitedAgencyAction(invitationId);
      // Success redirects to the dashboard; only a failure returns here.
      if (result?.error) setError(result.error);
      setJoiningId(null);
    });
  };

  return (
    <section className={styles.section} aria-labelledby="pending-invitations-title">
      <h2 id="pending-invitations-title" className={styles.title}>
        {invitations.length === 1 ? "You've been invited" : "You've been invited to more than one team"}
      </h2>
      <ul className={styles.list}>
        {invitations.map((invite) => (
          <li key={invite.id} className={styles.item}>
            <div>
              <p className={styles.agency}>{invite.agency_name}</p>
              <p className={styles.meta}>
                {invite.invited_by_name} invited you as {invite.role === "admin" ? "an admin" : "a member"}.
              </p>
            </div>
            <button
              type="button"
              className={styles.join}
              disabled={isPending}
              onClick={() => join(invite.id)}
            >
              {joiningId === invite.id ? "Joining…" : `Join ${invite.agency_name}`}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
};

export default PendingInvitations;
