import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings/plan" }));
vi.mock("@/app/(app)/settings/plan/actions", () => ({
  openBillingPortalAction: vi.fn(),
  refreshPlanAction: vi.fn(),
}));

import {
  openBillingPortalAction,
  refreshPlanAction,
} from "@/app/(app)/settings/plan/actions";
import { toast } from "sonner";
import PlanNotices from "./PlanNotices";

const openPortal = vi.mocked(openBillingPortalAction);
const refreshPlan = vi.mocked(refreshPlanAction);

const subscribed = {
  agencyId: "a1",
  agencyName: "Larkspur",
  planName: "Pro",
  status: "active",
  hasSubscription: true,
  cancelAtPeriodEnd: false,
  currentPeriodEnd: "2027-01-22T03:00:00Z",
  returnedFromCheckout: false,
};
const notYet = { ...subscribed, planName: "Free", hasSubscription: false, currentPeriodEnd: null };

beforeEach(() => {
  vi.clearAllMocks();
  refreshPlan.mockResolvedValue(undefined);
  window.history.replaceState(null, "", "/settings/plan");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PlanNotices", () => {
  it("says nothing when all is well", () => {
    const { container } = render(<PlanNotices {...subscribed} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks for a new payment method after a failed payment", async () => {
    openPortal.mockResolvedValue({ error: "Unable to open the billing portal" });
    render(<PlanNotices {...subscribed} status="past_due" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Your last payment didn't go through");
    await userEvent.click(screen.getByRole("button", { name: "Update payment method" }));
    expect(openPortal).toHaveBeenCalledWith("a1");
    expect(toast.error).toHaveBeenCalledWith("Unable to open the billing portal");
  });

  it("gives the day a cancelled plan ends, and a way to keep it", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    openPortal.mockResolvedValue({ redirectUrl: "https://billing.stripe.com/x" });
    render(<PlanNotices {...subscribed} cancelAtPeriodEnd />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your Pro plan ends on January 22, 2027. Larkspur moves to the Free plan after that.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Keep my plan" }));
    expect(assign).toHaveBeenCalledWith("https://billing.stripe.com/x");
  });

  it("waits for the plan after paying, then confirms it", async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/settings/plan?checkout=success");
    const { rerender } = render(<PlanNotices {...notYet} returnedFromCheckout />);
    expect(screen.getByRole("status")).toHaveTextContent("Your plan is switching on");
    expect(window.location.search).toBe("");

    await act(() => vi.advanceTimersByTimeAsync(2_500));
    expect(refreshPlan).toHaveBeenCalledTimes(1);

    // The refreshed page no longer has the query string.
    rerender(<PlanNotices {...subscribed} />);
    expect(screen.getByRole("status")).toHaveTextContent("You're on the Pro plan");
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(refreshPlan).toHaveBeenCalledTimes(1);
  });

  it("stops checking after a while, even if checks fail, and says not to pay again", async () => {
    vi.useFakeTimers();
    refreshPlan.mockRejectedValue(new Error("offline"));
    render(<PlanNotices {...notYet} returnedFromCheckout />);
    for (let i = 0; i < 20; i++) await act(() => vi.advanceTimersByTimeAsync(2_500));
    expect(refreshPlan).toHaveBeenCalledTimes(12);
    expect(screen.getByRole("status")).toHaveTextContent("no need to pay again");
  });
});
