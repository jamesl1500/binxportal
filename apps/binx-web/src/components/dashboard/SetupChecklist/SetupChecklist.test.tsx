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
    const project = screen.getByRole("link", { name: /new project/i });
    expect(project).not.toHaveTextContent("✓");
    expect(project).toHaveAttribute("href", "/projects/new");
    expect(screen.getByRole("link", { name: /get paid online/i })).toHaveAttribute("href", "/settings/invoicing");
  });

  it("sends the project step to client creation until a client exists", () => {
    render(<SetupChecklist agencyId="a1" hasClient={false} hasProject={false} />);
    const project = screen.getByRole("link", { name: /new project/i });
    expect(project).toHaveAttribute("href", "/clients/new");
    expect(project).toHaveTextContent(/add a client first/i);
  });
});
