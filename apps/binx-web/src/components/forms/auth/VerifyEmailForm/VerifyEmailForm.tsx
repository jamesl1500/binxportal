/**
 * Verify Email Form
 *
 * Renders the form for verifying a user's email address.
 *
 * Verification starts by itself as soon as the page loads in a browser, so
 * opening the emailed link signs the person straight in with no extra click.
 * It runs from script on purpose, not on the GET: mail scanners that only
 * fetch links (to check them for malware) don't run JavaScript, so they
 * can't use up the single-use token. The button stays as the fallback if
 * the automatic attempt fails.
 *
 * @module apps/binx-web/src/components/forms/auth/VerifyEmailForm/VerifyEmailForm.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import { verifyEmailAction } from "@/app/(auth)/auth/verify-email/actions";

import portalStyles from "@/components/portal-auth/portal-auth-form.module.scss";

import defaultStyles from "./VerifyEmailForm.module.scss";

interface VerifyEmailFormProps {
  /** The verification token from the emailed link — this alone authorizes the request. */
  token: string;
  /** Shown read-only for reassurance; not sent to the server. */
  email?: string;
  /** Carried through from signup when this account came from a client-portal invite — sends the user back to accept it instead of staff onboarding. */
  portalInviteToken?: string;
  /** "portal" swaps in the client portal's form skin (see portal-auth-form.module.scss). */
  variant?: "default" | "portal";
}

/**
 * Verify Email Form Component
 *
 * Shows the account's email (read-only) and a button that triggers
 * verification using the token from the emailed link.
 *
 * @returns {JSX.Element} The rendered verify email form component.
 */
const VerifyEmailForm = ({
  token,
  email,
  portalInviteToken,
  variant = "default",
}: VerifyEmailFormProps) => {
  const isPortal = variant === "portal";
  const styles = isPortal ? portalStyles : defaultStyles;
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const autoStarted = useRef(false);

  const handleVerify = () => {
    setFormError(null);

    startTransition(async () => {
      const result = await verifyEmailAction(token, portalInviteToken);

      if (result.error) {
        setFormError(result.error);
      }
    });
  };

  // Once per page load (the ref survives Strict Mode's double effect run).
  useEffect(() => {
    if (autoStarted.current) return;
    autoStarted.current = true;
    handleVerify();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on load
  }, []);

  return (
    <div className={styles.form}>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="email">
          Email
        </label>
        <input
          className={styles.input}
          id="email"
          type="email"
          value={email ?? ""}
          readOnly
          disabled
        />
      </div>

      {formError && <p className={styles.formError}>{formError}</p>}

      <button
        className={styles.submit}
        type="button"
        onClick={handleVerify}
        disabled={isPending}
      >
        {isPending
          ? "Verifying…"
          : isPortal
            ? "Verify and continue"
            : "Verify Email"}
      </button>
    </div>
  );
};

export default VerifyEmailForm;
