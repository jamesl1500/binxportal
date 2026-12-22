/**
 * auth.ts
 *
 * Server-only helpers for managing auth session cookies and talking to the
 * binx-api auth endpoints. Tokens are stored in httpOnly cookies (never
 * localStorage) so they can't be read by client-side JS.
 *
 * @module apps/binx-web/src/lib/auth.ts
 * @author Binx Portal
 */
import axios from "axios";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { cache } from "react";
import { api } from "@/lib/api";
import type { Schemas } from "@/lib/api-types";
import {
  type ApiErrorCode,
  type ApiErrorMeta,
  readApiError,
  withReference,
} from "@/lib/errors";

/**
 * TokenPair
 *
 * Represents a pair of access and refresh tokens returned by the binx-api.
 * The access token is used for authenticating API requests, while the refresh
 * token is used to obtain a new access token when the current one expires.
 *
 * @interface TokenPair
 */
export interface TokenPair {
  access_token: string;
  refresh_token: string;
}

/**
 * Error carrying the upstream binx-api HTTP status, so route handlers can
 * propagate it. `code`, `requestId` and `reference` come from binx-api's
 * error body (see lib/errors.ts) when the caller passed them along with
 * {@link apiErrorFrom}.
 */
export class AuthApiError extends Error {
  code?: ApiErrorCode;
  requestId?: string;
  reference?: string;
  fieldErrors?: Record<string, string>;

  constructor(
    message: string,
    public status: number,
    meta: ApiErrorMeta = {},
  ) {
    super(message);
    this.name = "AuthApiError";
    this.code = meta.code;
    this.requestId = meta.requestId;
    this.reference = meta.reference;
    this.fieldErrors = meta.fieldErrors;
  }
}

/**
 * The message to show for a binx-api error body. FastAPI's `detail` is
 * either a plain string (HTTPException) or a list of pydantic validation
 * errors (422). When binx-api reported the error (a 5xx), its reference is
 * appended ("… Reference: 7F3A9C21"), so every form and toast in the app
 * shows support something to look up in the admin console.
 */
export function extractDetailMessage(data: unknown, fallback: string): string {
  const detail = (data as { detail?: unknown } | undefined)?.detail;
  const { reference } = readApiError(data);

  if (typeof detail === "string") return withReference(detail, reference);

  if (Array.isArray(detail)) {
    const messages = detail
      .map((entry) =>
        entry && typeof entry === "object" && "msg" in entry
          ? String(entry.msg)
          : null,
      )
      .filter((msg): msg is string => Boolean(msg));
    if (messages.length > 0) return messages.join(" ");
  }

  return withReference(fallback, reference);
}

/**
 * The usual `catch` block for a binx-api call, in one line: an HTTP error
 * becomes an {@link AuthApiError} with the message, status, code and
 * reference; anything else (a network failure, a bug) is returned as-is
 * for the caller to rethrow.
 *
 * @example
 * } catch (error) {
 *   throw apiErrorFrom(error, "Unable to load the overview");
 * }
 */
export function apiErrorFrom(error: unknown, fallback: string): unknown {
  if (axios.isAxiosError(error) && error.response) {
    return new AuthApiError(
      extractDetailMessage(error.response.data, fallback),
      error.response.status,
      readApiError(error.response.data),
    );
  }
  return error;
}

/**
 * CurrentUser
 *
 * Represents the currently authenticated user as returned by the binx-api.
 * This interface includes basic user information such as ID, username, email,
 * full name, role, and status flags indicating whether the user is active and
 * verified.
 *
 * @interface CurrentUser
 */
export type CurrentUser = Schemas["UserRead"];

/**
 * Access and refresh token cookie names.
 *
 * These constants define the names of the cookies used to store the access and
 * refresh tokens in the user's browser. The access token cookie is used for
 * authenticating API requests, while the refresh token cookie is used to obtain
 * a new access token when the current one expires.
 *
 * @constant {string} ACCESS_TOKEN_COOKIE - The name of the cookie storing the access token.
 * @constant {string} REFRESH_TOKEN_COOKIE - The name of the cookie storing the refresh token.
 */
export const ACCESS_TOKEN_COOKIE = "binx_access_token";
export const REFRESH_TOKEN_COOKIE = "binx_refresh_token";

// Keep in sync with binx-api settings (core/config.py)
const ACCESS_TOKEN_MAX_AGE_SECONDS = 30 * 60;
const REFRESH_TOKEN_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** How long signing out waits for binx-api before just clearing the cookies. */
const LOGOUT_TIMEOUT_MS = 5_000;

/**
 * baseCookieOptions
 *
 * Base options for setting cookies, including httpOnly, secure, sameSite, and path.
 * These options ensure that the cookies are only accessible via HTTP requests,
 * are sent over secure connections in production, have a lax same-site policy,
 * and are available to all paths on the domain.
 *
 * @constant {object} baseCookieOptions - The base options for setting cookies.
 */
const baseCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

/**
 * Resolves this app's own origin so Server Actions can call our `/api/auth/*`
 * routes. In any real deployment set `NEXT_PUBLIC_SITE_URL` (or `APP_ORIGIN`) —
 * it's used verbatim and the request's `Host` / `X-Forwarded-Host` headers are
 * ignored, so a spoofed host header can't redirect an internal call (which
 * carries the login credentials / tokens) to an attacker's server. The header
 * fallback only applies when nothing is configured, i.e. local dev.
 */
export async function getInternalBaseUrl(): Promise<string> {
  const configured = process.env.APP_ORIGIN ?? process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/$/, "");

  const headerList = await headers();
  const host =
    headerList.get("x-forwarded-host") ??
    headerList.get("host") ??
    "localhost:3000";
  const protocol =
    headerList.get("x-forwarded-proto") ??
    (process.env.NODE_ENV === "production" ? "https" : "http");
  return `${protocol}://${host}`;
}

/**
 * Copies raw `Set-Cookie` header strings from an internal API call onto the
 * current request's cookies. Needed because calling our own Route Handler
 * (via `fetch()` or the `api` axios instance) runs it in an isolated request
 * context — its `cookies().set()` calls land on that nested response, not on
 * the Server Action's response, so they must be forwarded by hand.
 */
export async function forwardSetCookies(
  setCookieHeaders: string[] | undefined,
): Promise<void> {
  if (!setCookieHeaders || setCookieHeaders.length === 0) return;

  const cookieStore = await cookies();

  for (const header of setCookieHeaders) {
    const [pair, ...attributes] = header.split(";").map((part) => part.trim());
    const separatorIndex = pair.indexOf("=");
    const name = pair.slice(0, separatorIndex);
    const value = pair.slice(separatorIndex + 1);

    const options: Parameters<typeof cookieStore.set>[2] = {};
    for (const attribute of attributes) {
      const [rawKey, rawValue] = attribute.split("=");
      switch (rawKey.toLowerCase()) {
        case "max-age":
          options.maxAge = Number(rawValue);
          break;
        case "path":
          options.path = rawValue;
          break;
        case "samesite":
          options.sameSite = rawValue?.toLowerCase() as
            | "lax"
            | "strict"
            | "none";
          break;
        case "httponly":
          options.httpOnly = true;
          break;
        case "secure":
          options.secure = true;
          break;
      }
    }

    cookieStore.set(name, decodeURIComponent(value), options);
  }
}

/** Persists a fresh token pair from login/refresh into httpOnly cookies. */
export async function setAuthCookies(
  tokens: TokenPair,
  res: NextResponse | null,
): Promise<NextResponse | void> {
  const cookieStore = await cookies();

  // Set access/refresh cookies
  try {
    cookieStore.set(ACCESS_TOKEN_COOKIE, tokens.access_token, {
      ...baseCookieOptions,
      maxAge: ACCESS_TOKEN_MAX_AGE_SECONDS,
    });
    cookieStore.set(REFRESH_TOKEN_COOKIE, tokens.refresh_token, {
      ...baseCookieOptions,
      maxAge: REFRESH_TOKEN_MAX_AGE_SECONDS,
    });
  } catch (error) {
    console.error("Failed to set auth cookies:", error);
  }

  if (res) {
    try {
      res.cookies.set(ACCESS_TOKEN_COOKIE, tokens.access_token, {
        ...baseCookieOptions,
        maxAge: ACCESS_TOKEN_MAX_AGE_SECONDS,
      });
      res.cookies.set(REFRESH_TOKEN_COOKIE, tokens.refresh_token, {
        ...baseCookieOptions,
        maxAge: REFRESH_TOKEN_MAX_AGE_SECONDS,
      });

      return res;
    } catch (error) {
      console.error("Failed to set auth cookies on response:", error);
    }
  }
}

/** Removes the session cookies, logging the user out client-side. */
export async function clearAuthCookies(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(ACCESS_TOKEN_COOKIE);
  cookieStore.delete(REFRESH_TOKEN_COOKIE);
}

export async function getAccessToken(): Promise<string | undefined> {
  const cookieStore = await cookies();
  return cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
}

export async function getRefreshToken(): Promise<string | undefined> {
  const cookieStore = await cookies();
  return cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;
}

/**
 * getCurrentUser
 *
 * Validates the access token cookie against binx-api and returns the current
 * user, or null if there is no token or it's invalid/expired. This is the
 * canonical "is this token still good" check — it delegates to GET /users/me
 * rather than decoding the JWT locally.
 *
 * @function getCurrentUser
 * @returns {Promise<CurrentUser | null>} - The current user if authenticated, otherwise null.
 * @throws {Error} - Throws an error if the access token is invalid or expired.
 */
// Wrapped in React's per-request `cache()`: the layout and the page both ask
// for the current user, and without this every render hit GET /users/me
// twice. Server actions don't read it (none mutate-then-read the user), and
// each new request/refresh() gets a fresh value.
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const accessToken = await getAccessToken();
  if (!accessToken) return null;

  try {
    const { data } = await api.get<CurrentUser>("/users/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!data || !data.id) {
      throw new Error(
        "Failed to fetch current user: Invalid response from server",
      );
    }

    return data;
  } catch {
    return null;
  }
});

/**
 * refreshSession
 *
 * Exchanges the refresh token cookie for a new token pair and stores it.
 *
 * @function refreshSession
 * @returns {Promise<boolean>} - True if the session was successfully refreshed, otherwise false.
 */
export async function refreshSession(): Promise<boolean> {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) return false;

  try {
    const { data } = await api.post<TokenPair>("/auth/refresh", {
      refresh_token: refreshToken,
    });
    await setAuthCookies(data, null);
    return true;
  } catch {
    await clearAuthCookies();
    return false;
  }
}

/**
 * login
 *
 * Attempts to log in a user with the provided email and password. If successful,
 * it stores the returned token pair in httpOnly cookies and fetches the current
 * user. If the login fails, an error is thrown.
 *
 * @function login
 * @param {string} email - The user's email address.
 * @param {string} password - The user's password.
 * @returns {Promise<CurrentUser>} - The currently authenticated user.
 * @throws {Error} - Throws an error if the login fails or the current user cannot be fetched.
 */
export async function login(
  email: string,
  password: string,
): Promise<CurrentUser> {
  let data: TokenPair;

  try {
    ({ data } = await api.post<TokenPair>("/auth/login", { email, password }));
  } catch (error) {
    // Surface binx-api's actual reason (e.g. "Incorrect email or password") instead
    // of axios's generic "Request failed with status code 401".
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(error.response.data, "Unable to sign in"),
        error.response.status,
      );
    }
    throw error;
  }

  if (!data || !data.access_token || !data.refresh_token) {
    throw new Error("Login failed: Invalid response from server");
  }

  await setAuthCookies(data, null);

  // Fetch the current user after setting the cookies
  const user = await getCurrentUser();

  if (!user) {
    throw new Error("Login succeeded but current user could not be fetched");
  }

  return user;
}

export interface SignupInput {
  /** Omitted by the signup form — binx-api derives a handle from the email instead. A user can still set their own later from Profile. */
  userName?: string;
  email: string;
  fullName: string;
  password: string;
  /** Set when signup started from a client-portal invite link — see app/(portal-auth)/auth/portal-invite/page.tsx. */
  portalInviteToken?: string;
  /** Referring site or campaign tag — see lib/attribution.ts. */
  signupSource?: string;
}

/**
 * signup
 *
 * Creates a new account via binx-api. Unlike `login`, this does not issue
 * tokens — binx-api requires email verification before the account can sign
 * in, so no session cookies are set here.
 *
 * @function signup
 * @throws {AuthApiError} - Thrown with binx-api's reason (e.g. "Email already registered").
 */
export async function signup({
  userName,
  email,
  fullName,
  password,
  portalInviteToken,
  signupSource,
}: SignupInput): Promise<string> {
  try {
    const { data } = await api.post<{ message: string }>("/auth/signup", {
      user_name: userName,
      email,
      full_name: fullName,
      password,
      portal_invite_token: portalInviteToken,
      signup_source: signupSource,
    });
    return data.message;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(error.response.data, "Unable to create account"),
        error.response.status,
      );
    }
    throw error;
  }
}

/** Adds one anonymous signup-page view to the funnel's daily counter. */
export async function recordSignupView(
  source: string | undefined,
  headers: Record<string, string>,
): Promise<void> {
  await api.post("/funnel/signup-view", { source }, { headers });
}

/** Counts one start or finish of the public demo, for the same report. */
export async function recordDemoEvent(
  step: "started" | "finished",
  source: string | undefined,
  headers: Record<string, string>,
): Promise<void> {
  await api.post("/funnel/demo", { step, source }, { headers });
}

/**
 * requestPasswordReset
 *
 * Asks binx-api to send a password-reset email. Always resolves (binx-api
 * intentionally returns a generic success message whether or not the email
 * exists, to avoid leaking account existence).
 *
 * @function requestPasswordReset
 * @throws {AuthApiError} - Thrown if binx-api rejects the request outright (e.g. malformed email).
 */
export async function requestPasswordReset(email: string): Promise<string> {
  try {
    const { data } = await api.post<{ message: string }>(
      "/auth/forgot-password",
      { email },
    );
    return data.message;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(
          error.response.data,
          "Unable to process your request",
        ),
        error.response.status,
      );
    }
    throw error;
  }
}

/**
 * resendVerification
 *
 * Asks binx-api to resend the account-verification email. Always resolves
 * (binx-api intentionally returns a generic success message whether or not
 * the email exists, to avoid leaking account existence).
 *
 * @function resendVerification
 * @throws {AuthApiError} - Thrown if binx-api rejects the request outright (e.g. malformed email).
 */
export async function resendVerification(
  email: string,
  portalInviteToken?: string,
  /** Asked from the client portal: the link then leads back to their invite. */
  portal?: boolean,
): Promise<string> {
  try {
    const { data } = await api.post<{ message: string }>(
      "/auth/resend-verification",
      { email, portal_invite_token: portalInviteToken, portal },
    );
    return data.message;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(
          error.response.data,
          "Unable to process your request",
        ),
        error.response.status,
      );
    }
    throw error;
  }
}

/**
 * resetPassword
 *
 * Exchanges a password-reset token (from the emailed link) for a new password.
 *
 * @function resetPassword
 * @throws {AuthApiError} - Thrown with binx-api's reason (e.g. "Invalid or expired token").
 */
export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<string> {
  try {
    const { data } = await api.post<{ message: string }>(
      "/auth/reset-password",
      {
        token,
        new_password: newPassword,
      },
    );
    return data.message;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(error.response.data, "Unable to reset password"),
        error.response.status,
      );
    }
    throw error;
  }
}

/**
 * logout
 *
 * Ends the session: revokes its refresh token in binx-api, so a copy of the
 * cookie can't be used to get back in, and clears the cookies. Signing out
 * always works on this device, even if binx-api can't be reached.
 *
 * @function logout
 * @returns {Promise<void>} - A promise that resolves when the cookies have been cleared.
 */
export async function logout(): Promise<void> {
  const refreshToken = await getRefreshToken();
  if (refreshToken) {
    await api
      .post(
        "/auth/logout",
        { refresh_token: refreshToken },
        { timeout: LOGOUT_TIMEOUT_MS },
      )
      .catch(() => undefined);
  }
  await clearAuthCookies();
}

/**
 * getEmailVerificationTarget
 *
 * Looks up the account a verification token belongs to WITHOUT consuming it,
 * so the verify-email page can preview the account's email and confirm the
 * token is valid before the user actually clicks "Verify Email".
 *
 * @function getEmailVerificationTarget
 * @param {string} token - The verification token from the emailed link.
 * @returns {Promise<string>} The email address the token belongs to.
 * @throws {AuthApiError} - Thrown if the token is missing/invalid/expired.
 */
export async function getEmailVerificationTarget(
  token: string,
): Promise<string> {
  try {
    const { data } = await api.get<{ email: string }>("/auth/verify-email", {
      params: { token },
    });
    return data.email;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(
          error.response.data,
          "Invalid or expired verification link",
        ),
        error.response.status,
      );
    }
    throw error;
  }
}

/**
 * verifyEmail
 *
 * Exchanges an email-verification token (from the emailed link) for an
 * activated, signed-in account. binx-api issues a fresh token pair on
 * successful verification, so — like `login()` — this stores session
 * cookies before returning, letting the caller drop straight into onboarding
 * without a separate sign-in step.
 *
 * @function verifyEmail
 * @param {string} token - The verification token sent to the user's email.
 * @throws {AuthApiError} - Thrown with binx-api's reason (e.g. "Invalid or expired token").
 */
export async function verifyEmail(token: string): Promise<string> {
  let data: TokenPair & { message: string };

  try {
    ({ data } = await api.post<TokenPair & { message: string }>(
      "/auth/verify-email",
      { token },
    ));
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(error.response.data, "Unable to verify email"),
        error.response.status,
      );
    }
    throw error;
  }

  if (!data || !data.access_token || !data.refresh_token) {
    throw new Error("Verification failed: Invalid response from server");
  }

  await setAuthCookies(data, null);
  return data.message;
}

/**
 * getEmailChangeTarget
 *
 * Looks up the pending new email address for an email-change confirmation
 * token WITHOUT consuming it, so the confirm-email page can preview it
 * before the user actually clicks "Confirm".
 *
 * @function getEmailChangeTarget
 * @param {string} token - The confirmation token from the emailed link.
 * @returns {Promise<string>} The pending new email address.
 * @throws {AuthApiError} - Thrown if the token is missing/invalid/expired.
 */
export async function getEmailChangeTarget(token: string): Promise<string> {
  try {
    const { data } = await api.get<{ new_email: string }>(
      "/auth/confirm-email",
      { params: { token } },
    );
    return data.new_email;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(
          error.response.data,
          "Invalid or expired confirmation link",
        ),
        error.response.status,
      );
    }
    throw error;
  }
}

/**
 * confirmEmailChange
 *
 * Exchanges an email-change confirmation token (from the emailed link) for
 * the completed change. Unlike `verifyEmail`, this doesn't issue a new
 * session — the confirming browser may not even be the one that's signed
 * in — so there are no cookies to set here.
 *
 * @function confirmEmailChange
 * @param {string} token - The confirmation token sent to the new email address.
 * @throws {AuthApiError} - Thrown with binx-api's reason (e.g. "Invalid or expired token").
 */
export async function confirmEmailChange(token: string): Promise<string> {
  try {
    const { data } = await api.post<{ message: string }>(
      "/auth/confirm-email",
      { token },
    );
    return data.message;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(
          error.response.data,
          "Unable to confirm email change",
        ),
        error.response.status,
      );
    }
    throw error;
  }
}
