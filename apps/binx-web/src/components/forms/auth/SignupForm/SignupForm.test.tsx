import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Isolate the component from the real signupAction server action.
vi.mock("@/app/(auth)/auth/signup/actions", () => ({
  signupAction: vi.fn(),
  recordSignupViewAction: vi.fn(),
}));
vi.mock("@/app/(auth)/auth/login/actions", () => ({
  resendVerificationAction: vi.fn(),
}));

import { resendVerificationAction } from "@/app/(auth)/auth/login/actions";
import { signupAction } from "@/app/(auth)/auth/signup/actions";

import SignupForm from "./SignupForm";

const mockedSignupAction = vi.mocked(signupAction);

beforeEach(() => {
  vi.clearAllMocks();
});

/** Fills every field with values that satisfy the zod schema, so tests that
 * don't care about validation can get straight to submitting. */
async function fillValidForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Full name"), "A B");
  await user.type(screen.getByLabelText("Email"), "a@b.com");
  await user.type(screen.getByLabelText("Password"), "str0ng-pass-phrase");
}

describe("SignupForm", () => {
  it("offers to resend the email, keeping any portal invite", async () => {
    mockedSignupAction.mockResolvedValueOnce({ message: "Account created." });
    vi.mocked(resendVerificationAction).mockResolvedValueOnce({ message: "ok" });
    const user = userEvent.setup();
    render(<SignupForm portalInviteToken="inv-token" />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));
    await user.click(await screen.findByRole("button", { name: "Resend email" }));

    expect(resendVerificationAction).toHaveBeenCalledWith("a@b.com", "inv-token");
    expect(await screen.findByText(/sent again/i)).toBeInTheDocument();
  });

  // Unlike LoginForm, a successful signup doesn't redirect (binx-api requires
  // email verification first) — instead the whole form is swapped out for a
  // confirmation message. This test proves that swap happens and that the
  // action received the fields in the right order/shape.
  it("submits and shows the confirmation message on success", async () => {
    mockedSignupAction.mockResolvedValueOnce({ message: "Account created. Check your email to verify your address." });
    const user = userEvent.setup();
    render(<SignupForm />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByText("Account created. Check your email to verify your address.")).toBeInTheDocument();
    expect(mockedSignupAction).toHaveBeenCalledWith("a@b.com", "A B", "str0ng-pass-phrase", undefined, undefined);
  });

  it("shows the server error on failure", async () => {
    mockedSignupAction.mockResolvedValueOnce({ error: "Email already registered" });
    const user = userEvent.setup();
    render(<SignupForm />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByText("Email already registered")).toBeInTheDocument();
  });

  it("threads the portal invite token through on submit", async () => {
    mockedSignupAction.mockResolvedValueOnce({ message: "Account created. Check your email to verify your address." });
    const user = userEvent.setup();
    render(<SignupForm portalInviteToken="inv-token" />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(mockedSignupAction).toHaveBeenCalledWith("a@b.com", "A B", "str0ng-pass-phrase", "inv-token", undefined);
  });

  it("prefills and locks the email field when lockedEmail is given", async () => {
    render(<SignupForm portalInviteToken="inv-token" lockedEmail="casey@northwind.example" />);

    const emailField = screen.getByLabelText("Email");
    expect(emailField).toHaveValue("casey@northwind.example");
    expect(emailField).toHaveAttribute("readonly");
    expect(screen.getByText(/this invite is for casey@northwind.example/i)).toBeInTheDocument();
  });
});
