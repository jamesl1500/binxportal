import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/dashboard/setup-actions", () => ({
  dismissSetupChecklistAction: vi.fn(),
}));

import SetupChecklist from "./SetupChecklist";

describe("SetupChecklist", () => {
  it("links to each next step and ticks the finished ones", () => {
    render(<SetupChecklist agencyId="a1" hasClient hasProject={false} />);

    expect(screen.getByRole("link", { name: /add your first client ✓/i })).toHaveAttribute("href", "/clients/new");
    expect(screen.getByRole("link", { name: /start a project/i })).not.toHaveTextContent("✓");
    expect(screen.getByRole("link", { name: /get paid online/i })).toHaveAttribute("href", "/settings/invoicing");
  });
});
