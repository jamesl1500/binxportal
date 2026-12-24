/**
 * SignupForm.tsx
 *
 * Client-side signup form: react-hook-form + zod for validation, and the
 * `signupAction` server action for account creation (see lib/auth.ts).
 * binx-api requires email verification, so on success this shows a
 * "check your inbox" panel with a resend button instead of redirecting.
 *
 * @module apps/binx-web/src/components/forms/auth/SignupForm/SignupForm.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import { resendVerificationAction } from "@/app/(auth)/auth/login/actions";
import {
  recordSignupViewAction,
  signupAction,
} from "@/app/(auth)/auth/signup/actions";
import { captureSignupSource } from "@/lib/attribution";
import { PLAN_INTENT_STORAGE_KEY } from "@/lib/plan-intent";

import portalStyles from "@/components/portal-auth/portal-auth-form.module.scss";

import defaultStyles from "./SignupForm.module.scss";

const signupSchema = z.object({
  fullName: z.string().min(1, "Full name is required"),
  email: z.email("Enter a valid email address"),
  password: z.string().min(12, "Use at least 12 characters"),
});

type SignupValues = z.infer<typeof signupSchema>;

interface SignupFormProps {
  /** Set when arriving from a client-portal invite link — threaded through to verification so it isn't lost. */
  portalInviteToken?: string;
  /** Prefills (and locks) the email field to the invited address, so a client can't accidentally sign up under a different one. */
  lockedEmail?: string;
  /**
   * The `?plan=` a marketing pricing-page CTA was clicked with. Stashed in
   * localStorage (best-effort — see lib/plan-intent.ts) so onboarding step
   * three can highlight the matching card once the agency exists. Free
   * needs no highlight — it's already the default.
   */
  planIntent?: string;
  /** "portal" swaps in the client portal's form skin (see portal-auth-form.module.scss). */
  variant?: "default" | "portal";
}

const SignupForm = ({
  portalInviteToken,
  lockedEmail,
  planIntent,
  variant = "default",
}: SignupFormProps) => {
  const styles = variant === "portal" ? portalStyles : defaultStyles;
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [isResending, startResend] = useTransition();

  // Count the view for the funnel. Client invitees aren't prospects.
  useEffect(() => {
    if (portalInviteToken) return;
    void recordSignupViewAction(captureSignupSource());
  }, [portalInviteToken]);

  useEffect(() => {
    if (!planIntent || planIntent === "free") return;
    try {
      window.localStorage.setItem(PLAN_INTENT_STORAGE_KEY, planIntent);
    } catch {
      // A private/locked-down browser can throw here — the funnel works
      // identically with no intent stashed, so just skip it.
    }
  }, [planIntent]);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      fullName: "",
      email: lockedEmail ?? "",
      password: "",
    },
  });

  const onSubmit = (values: SignupValues) => {
    setFormError(null);
    setSuccessMessage(null);

    startTransition(async () => {
      const result = await signupAction(
        values.email,
        values.fullName,
        values.password,
        portalInviteToken,
        captureSignupSource(),
      );

      if (result?.error) {
        setFormError(result.error);
      }

      if (result?.message) {
        setSentTo(values.email);
        setSuccessMessage(result.message);
      }
    });
  };

  const handleResend = () => {
    setResendNote(null);
    startResend(async () => {
      const result = await resendVerificationAction(sentTo, portalInviteToken);
      setResendNote(
        result.error ?? "Sent again. It can take a minute to arrive.",
      );
    });
  };

  if (successMessage) {
    return (
      <div className={styles.form}>
        <p className={styles.formSuccess} role="status">
          {successMessage}
        </p>
        <p className={styles.hint}>
          We sent the link to <strong>{sentTo}</strong>. Nothing there? Check
          your spam folder, or send it again.
        </p>
        <button
          type="button"
          className={styles.submit}
          onClick={handleResend}
          disabled={isResending}
        >
          {isResending ? "Sending…" : "Resend email"}
        </button>
        {resendNote && (
          <p className={styles.hint} role="status">
            {resendNote}
          </p>
        )}
        <button
          type="button"
          className={defaultStyles.textButton}
          onClick={() => {
            setSuccessMessage(null);
            setResendNote(null);
          }}
        >
          Wrong address? Start again
        </button>
      </div>
    );
  }

  return (
    <form method="post" className={styles.form} onSubmit={handleSubmit(onSubmit)} noValidate>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="fullName">
          Full name
        </label>
        <input
          id="fullName"
          type="text"
          autoComplete="name"
          className={styles.input}
          aria-invalid={Boolean(errors.fullName)}
          aria-describedby="fullName-hint"
          {...register("fullName")}
        />
        <p id="fullName-hint" className={styles.hint}>
          {portalInviteToken
            ? "Shown to the agency that invited you, on your messages and approvals."
            : "Shown to your teammates and the clients you invite, on messages, tasks and approvals."}
        </p>
        {errors.fullName && (
          <p className={styles.error}>{errors.fullName.message}</p>
        )}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="email">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          className={styles.input}
          aria-invalid={Boolean(errors.email)}
          readOnly={Boolean(lockedEmail)}
          {...register("email")}
        />
        {lockedEmail && (
          <p className={styles.hint}>
            This invite is for {lockedEmail} — sign up with this address.
          </p>
        )}
        {errors.email && <p className={styles.error}>{errors.email.message}</p>}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          className={styles.input}
          aria-invalid={Boolean(errors.password)}
          aria-describedby="password-hint"
          {...register("password")}
        />
        <div className={defaultStyles.passwordRow}>
          <p id="password-hint" className={styles.hint}>
            At least 12 characters. A short phrase works well.
          </p>
          <button
            type="button"
            className={defaultStyles.textButton}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((shown) => !shown)}
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>
        {errors.password && (
          <p className={styles.error}>{errors.password.message}</p>
        )}
      </div>

      {formError && <p className={styles.formError}>{formError}</p>}

      <p className={styles.hint}>
        By creating an account you agree to our{" "}
        <a href="/terms" target="_blank" rel="noopener">
          Terms
        </a>{" "}
        and{" "}
        <a href="/privacy" target="_blank" rel="noopener">
          Privacy Policy
        </a>
        .{!portalInviteToken && " Free plan, no card required."}
      </p>

      <button type="submit" className={styles.submit} disabled={isPending}>
        {isPending ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
};

export default SignupForm;
