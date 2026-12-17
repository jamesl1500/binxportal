/**
 * Verify Email Form Test
 *
 * This module contains the tests for the VerifyEmailForm component.
 *
 * @module apps/binx-web/src/components/forms/auth/VerifyEmailForm/VerifyEmailForm.test.tsx
 * @author Binx Portal
 */

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Isolate the component under test by mocking its server action dependency.
vi.mock("@/app/(auth)/auth/verify-email/actions", () => ({
  verifyEmailAction: vi.fn(),
}));

import { verifyEmailAction } from "@/app/(auth)/auth/verify-email/actions";

import VerifyEmailForm from "./VerifyEmailForm";

const mockedVerifyEmailAction = vi.mocked(verifyEmailAction);

beforeEach(() => {
  vi.clearAllMocks();
  mockedVerifyEmailAction.mockResolvedValue({});
});

describe("VerifyEmailForm", () => {
  // The email is shown for reassurance only — it comes from the emailed
  // link's query param, is read-only, and is never sent back to the server
  // (the token alone authorizes verification).
  it("shows the email read-only and never lets it be edited", () => {
    render(<VerifyEmailForm token="test-token" email="valid@example.com" />);

    const emailInput = screen.getByLabelText("Email");
    expect(emailInput).toHaveValue("valid@example.com");
    expect(emailInput).toHaveAttribute("readonly");
  });

  // Opening the emailed link verifies straight away: no extra click. Only the
  // token is sent (binx-api's /auth/verify-email takes no email). On success
  // the action itself redirects into onboarding (see verify-email/actions.ts).
  it("verifies with just the token as soon as it loads", async () => {
    mockedVerifyEmailAction.mockResolvedValueOnce({});
    render(<VerifyEmailForm token="test-token" email="valid@example.com" />);

    await waitFor(() =>
      expect(mockedVerifyEmailAction).toHaveBeenCalledWith(
        "test-token",
        undefined,
      ),
    );
    expect(mockedVerifyEmailAction).toHaveBeenCalledTimes(1);
  });

  it("shows the server error and lets the button try again", async () => {
    mockedVerifyEmailAction
      .mockResolvedValueOnce({ error: "Invalid or expired token" })
      .mockResolvedValueOnce({});
    const user = userEvent.setup();
    render(<VerifyEmailForm token="bad-token" email="valid@example.com" />);

    expect(
      await screen.findByText("Invalid or expired token"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /verify email/i }));
    expect(mockedVerifyEmailAction).toHaveBeenCalledTimes(2);
  });

  it("threads a pending portal invite token through on verify", async () => {
    mockedVerifyEmailAction.mockResolvedValueOnce({});
    render(
      <VerifyEmailForm
        token="test-token"
        email="valid@example.com"
        portalInviteToken="inv-token"
      />,
    );

    await waitFor(() =>
      expect(mockedVerifyEmailAction).toHaveBeenCalledWith(
        "test-token",
        "inv-token",
      ),
    );
  });
});
