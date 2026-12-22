import { render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// LoginForm is a client component that calls the `loginAction` Server Action
// on submit. We don't want to actually hit our route/binx-api in a component
// test, so we replace the whole actions module with a mock we control.
vi.mock("@/app/(auth)/auth/login/actions", () => ({
  loginAction: vi.fn(),
  resendVerificationAction: vi.fn(),
}));

import { loginAction, resendVerificationAction } from "@/app/(auth)/auth/login/actions";
import { useLoginPreferencesStore } from "@/stores/use-login-preferences-store";

import LoginForm from "./LoginForm";

const mockedLoginAction = vi.mocked(loginAction);
const mockedResendVerificationAction = vi.mocked(resendVerificationAction);

beforeEach(() => {
  vi.clearAllMocks();
  // The zustand store persists to localStorage (via the `persist` middleware)
  // and is a module-level singleton, so its state would otherwise leak
  // between tests (e.g. a "remembered" email from one test showing up as the
  // default value in the next). Reset both the storage and the store itself.
  window.localStorage.clear();
  useLoginPreferencesStore.setState({ rememberedEmail: "" });
});

describe("LoginForm", () => {
  // Submitting a completely empty form should trigger the zod validation
  // messages client-side and never even attempt to call the server action —
  // this is the "don't waste a network round trip on obviously bad input" check.
  it("shows validation errors and never calls loginAction for invalid input", async () => {
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.click(screen.getByRole("button", { name: /sign in/i }));

    // `findByText` (vs `getByText`) waits for the DOM to update, since
    // react-hook-form's validation + re-render happens asynchronously.
    expect(await screen.findByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.getByText("Password must be at least 8 characters")).toBeInTheDocument();
    expect(mockedLoginAction).not.toHaveBeenCalled();
  });

  // Once client-side validation passes, the form calls loginAction() and
  // renders whatever error message it resolves with (it never throws — see
  // the action's own tests) inside the `.formError` paragraph.
  it("submits valid credentials and shows the server error", async () => {
    mockedLoginAction.mockResolvedValueOnce({ error: "Incorrect email or password" });
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText("Incorrect email or password")).toBeInTheDocument();
    expect(mockedLoginAction).toHaveBeenCalledWith("a@b.com", "password123", undefined);
  });

  // The client portal renders the same form in its own skin: recovery stays
  // on the portal's pages, and a pending invitation rides along to the action
  // so signing in lands back on it.
  it("keeps the portal variant on the portal's pages and passes the invite through", async () => {
    mockedLoginAction.mockResolvedValueOnce({});
    const user = userEvent.setup();
    render(<LoginForm variant="portal" portalInviteToken="inv-123" />);

    expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/portal/forgot-password");

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(mockedLoginAction).toHaveBeenCalledWith("a@b.com", "password123", "inv-123"));
  });

  // Checking "remember me" should persist the typed email into the zustand
  // store on submit, so a future visit can prefill the email field.
  it("remembers the email when 'remember me' is checked", async () => {
    mockedLoginAction.mockResolvedValueOnce({});
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByLabelText("Remember me on this device"));
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(mockedLoginAction).toHaveBeenCalled());
    expect(useLoginPreferencesStore.getState().rememberedEmail).toBe("a@b.com");
  });

  // Regression: hydrating the server's HTML kept its empty email field, so a
  // remembered email was saved but never shown.
  it("fills in the remembered email on a server-rendered page", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<LoginForm />);
    document.body.appendChild(container);
    useLoginPreferencesStore.setState({ rememberedEmail: "a@b.com" });

    render(<LoginForm />, { container, hydrate: true });

    expect(await screen.findByLabelText("Email")).toHaveValue("a@b.com");
    expect(screen.getByLabelText("Remember me on this device")).toBeChecked();
  });

  // An unverified-account login failure carries `unverifiedEmail` (see
  // actions.ts) — the form should offer a resend button instead of just a
  // dead-end error, and clicking it should call resendVerificationAction with
  // the attempted email and show its result message.
  it("offers to resend the verification email when login fails as unverified", async () => {
    mockedLoginAction.mockResolvedValueOnce({ error: "Email not verified", unverifiedEmail: "a@b.com" });
    mockedResendVerificationAction.mockResolvedValueOnce({
      message: "If that account exists, a verification email has been sent.",
    });
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    const resendButton = await screen.findByRole("button", { name: /resend verification email/i });
    await user.click(resendButton);

    expect(mockedResendVerificationAction).toHaveBeenCalledWith("a@b.com", undefined, false);
    expect(
      await screen.findByText("If that account exists, a verification email has been sent."),
    ).toBeInTheDocument();
  });

  // Regression: the new link used to forget the invite, so a client verified
  // into staff onboarding ("Name your agency") instead of their portal.
  it("keeps a client's invite when resending from the portal", async () => {
    mockedLoginAction.mockResolvedValueOnce({ error: "Email not verified", unverifiedEmail: "a@b.com" });
    mockedResendVerificationAction.mockResolvedValueOnce({ message: "Sent." });
    const user = userEvent.setup();
    render(<LoginForm variant="portal" portalInviteToken="invite-1" />);

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    await user.click(await screen.findByRole("button", { name: /resend verification email/i }));

    expect(mockedResendVerificationAction).toHaveBeenCalledWith("a@b.com", "invite-1", true);
  });

  // A plain wrong-password error carries no unverifiedEmail — no resend
  // button should render for it.
  it("does not offer a resend button for a plain incorrect-password error", async () => {
    mockedLoginAction.mockResolvedValueOnce({ error: "Incorrect email or password" });
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText("Incorrect email or password")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /resend verification email/i })).not.toBeInTheDocument();
  });
});
