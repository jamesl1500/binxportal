/**
 * LoginForm.tsx
 *
 * Client-side login form: react-hook-form + zod for validation, zustand for
 * remembering the last-used email, and the `loginAction` server action for
 * the actual authentication call (see lib/auth.ts).
 *
 * @module apps/binx-web/src/components/forms/auth/LoginForm/LoginForm.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import {
  loginAction,
  resendVerificationAction,
} from "@/app/(auth)/auth/login/actions";
import { useLoginPreferencesStore } from "@/stores/use-login-preferences-store";

import portalStyles from "@/components/portal-auth/portal-auth-form.module.scss";

import defaultStyles from "./LoginForm.module.scss";

/**
 * Login Schema
 *
 * This schema defines the validation rules for the login form using Zod.
 * It ensures that the email is a valid email address,
 * the password is at least 8 characters long, and the rememberMe
 * field is a boolean.
 *
 * @constant {z.ZodObject} loginSchema - The Zod schema for validating login form inputs.
 */
const loginSchema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  rememberMe: z.boolean(),
});

type LoginValues = z.infer<typeof loginSchema>;

/**
 * LoginForm Component
 *
 * This component renders a login form that allows users to enter their email,
 * password, and an option to remember their email for future logins. It uses react-hook-form for form state management and validation, and zustand for managing the remembered email state.
 *
 * @component
 * @returns {JSX.Element} - The rendered login form component.
 */
interface LoginFormProps {
  /** "portal" swaps in the client portal's form skin (see portal-auth-form.module.scss). */
  variant?: "default" | "portal";
  /**
   * A pending client-portal invite to return to after signing in — see
   * loginAction. Only the portal's invite page passes this.
   */
  portalInviteToken?: string;
}

const LoginForm = ({ variant = "default", portalInviteToken }: LoginFormProps) => {
  const isPortal = variant === "portal";
  const styles = isPortal ? portalStyles : defaultStyles;

  const rememberedEmail = useLoginPreferencesStore(
    (state) => state.rememberedEmail,
  );
  const setRememberedEmail = useLoginPreferencesStore(
    (state) => state.setRememberedEmail,
  );

  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  // Set only when login failed specifically because the account isn't
  // verified yet — see LoginActionResult.unverifiedEmail — so we can offer a
  // resend button instead of leaving the user stuck on a dead-end error.
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [isResendPending, startResendTransition] = useTransition();
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: rememberedEmail,
      password: "",
      rememberMe: Boolean(rememberedEmail),
    },
  });

  // The server can't see the remembered email, so the page arrives without it
  // and the form keeps those first (empty) defaults. Fill it in once here.
  useEffect(() => {
    const remembered = useLoginPreferencesStore.getState().rememberedEmail;
    if (!remembered || getValues("email")) return;
    setValue("email", remembered);
    setValue("rememberMe", true);
  }, [getValues, setValue]);

  const onSubmit = (values: LoginValues) => {
    setFormError(null);
    setUnverifiedEmail(null);
    setResendMessage(null);
    setRememberedEmail(values.rememberMe ? values.email : null);

    startTransition(async () => {
      const result = await loginAction(
        values.email,
        values.password,
        portalInviteToken,
      );
      if (result?.error) {
        setFormError(result.error);
        setUnverifiedEmail(result.unverifiedEmail ?? null);
      }
    });
  };

  const onResendVerification = () => {
    if (!unverifiedEmail) return;
    setResendMessage(null);

    startResendTransition(async () => {
      const result = await resendVerificationAction(
        unverifiedEmail,
        portalInviteToken,
        isPortal,
      );
      setResendMessage(result.message ?? result.error ?? null);
    });
  };

  return (
    <form method="post" className={styles.form} onSubmit={handleSubmit(onSubmit)} noValidate>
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
          {...register("email")}
        />
        {errors.email && <p className={styles.error}>{errors.email.message}</p>}
      </div>

      <div className={styles.field}>
        <div className={styles.labelRow}>
          <label className={styles.label} htmlFor="password">
            Password
          </label>
          <a
            className={styles.forgotLink}
            href={isPortal ? "/portal/forgot-password" : "/auth/forgot-password"}
          >
            Forgot password?
          </a>
        </div>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          className={styles.input}
          aria-invalid={Boolean(errors.password)}
          {...register("password")}
        />
        {errors.password && (
          <p className={styles.error}>{errors.password.message}</p>
        )}
      </div>

      <label className={styles.checkboxRow}>
        <input
          type="checkbox"
          className={styles.checkbox}
          {...register("rememberMe")}
        />
        Remember me on this device
      </label>

      {formError && (
        <p className={styles.formError}>
          {formError}
          {unverifiedEmail && !resendMessage && (
            <>
              {" "}
              <button
                type="button"
                className={styles.resendLink}
                onClick={onResendVerification}
                disabled={isResendPending}
              >
                {isResendPending ? "Resending…" : "Resend verification email"}
              </button>
            </>
          )}
        </p>
      )}

      {resendMessage && <p className={styles.formSuccess}>{resendMessage}</p>}

      <button type="submit" className={styles.submit} disabled={isPending}>
        {isPending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
};

export default LoginForm;
