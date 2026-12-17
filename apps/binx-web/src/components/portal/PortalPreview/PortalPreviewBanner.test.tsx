import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import PortalOnboardingProvider from "@/components/portal/PortalOnboardingProvider/PortalOnboardingProvider";

vi.mock("@/app/(app)/actions", () => ({ updateTutorialProgressAction: vi.fn() }));

import { updateTutorialProgressAction } from "@/app/(app)/actions";
import PortalPreviewBanner from "./PortalPreviewBanner";
import type { PortalPreviewValue } from "./PortalPreviewProvider";

const preview: PortalPreviewValue = {
  clientId: "c1",
  clientName: "Northwind",
  contactId: "k1",
  contactName: "Dana Client",
  staffName: "Olivia",
  contacts: [
    { id: "k2", full_name: "Sam Client", title: null, is_primary: true },
    { id: "k1", full_name: "Dana Client", title: null, is_primary: false },
  ],
};

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  assign = vi.fn();
  Object.defineProperty(window, "location", {
    value: {
      assign,
      pathname: "/portal/invoices",
      search: "?x=1",
      origin: "http://localhost:3000",
    },
    writable: true,
    configurable: true,
  });
});

function renderBanner(overrides: Partial<PortalPreviewValue> = {}) {
  return render(
    <PortalOnboardingProvider
      initialProgress={{ tour_completed: true, dismissed_popups: ["portal-welcome"] }}
      persist={false}
    >
      <PortalPreviewBanner preview={{ ...preview, ...overrides }} mode="page" device="desktop" />
    </PortalOnboardingProvider>,
  );
}

describe("PortalPreviewBanner", () => {
  it("says whose portal this is, as whom, and that it's read-only", () => {
    renderBanner();
    const region = screen.getByRole("region", { name: "Portal preview" });
    expect(region).toHaveTextContent("Previewing Northwind as Dana Client");
    expect(region).toHaveTextContent("Read-only");
    expect(screen.getByRole("link", { name: /Exit preview/ })).toHaveAttribute(
      "href",
      "/portal/preview/exit",
    );
  });

  it("names a newly invited contact when there's no contact", () => {
    renderBanner({ contactId: null, contactName: "Northwind" });
    expect(screen.getByRole("region")).toHaveTextContent("as a new contact");
    expect(screen.getByRole("combobox", { name: "View as" })).toHaveValue("new");
  });

  it("switches contact on the same portal page", async () => {
    renderBanner();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "View as" }), "k2");
    const href = new URL(assign.mock.calls[0][0], "http://localhost:3000");
    expect(href.pathname).toBe("/portal/preview/start");
    expect(href.searchParams.get("contact")).toBe("k2");
    expect(href.searchParams.get("to")).toBe("/portal/invoices?x=1");
  });

  it("opens the same page at phone size", async () => {
    renderBanner();
    expect(screen.getByRole("button", { name: "Desktop" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Phone" }));
    const href = new URL(assign.mock.calls[0][0], "http://localhost:3000");
    expect(href.pathname).toBe("/portal/preview");
    expect(href.searchParams.get("device")).toBe("phone");
    expect(href.searchParams.get("path")).toBe("/portal/invoices?x=1");
  });

  it("replays the welcome tour without saving anything", async () => {
    renderBanner();
    await userEvent.click(screen.getByRole("button", { name: /Welcome tour/ }));
    expect(updateTutorialProgressAction).not.toHaveBeenCalled();
  });
});
