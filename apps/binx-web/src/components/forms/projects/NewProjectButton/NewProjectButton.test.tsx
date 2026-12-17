import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Renders a PageCoachmark on the link, which reads tutorial state via
// context — not under test here.
vi.mock("@/components/tutorial/TutorialProvider/TutorialProvider", () => ({
  useTutorial: () => ({ isPopupDismissed: () => true, dismissPopup: vi.fn() }),
}));

import NewProjectButton from "./NewProjectButton";

describe("NewProjectButton", () => {
  it("links to /projects/new", () => {
    render(<NewProjectButton />);
    expect(screen.getByRole("link", { name: /new project/i })).toHaveAttribute("href", "/projects/new");
  });

  it("becomes 'Add a client' when there's no client to start a project for", () => {
    render(<NewProjectButton hasClient={false} />);
    expect(screen.getByRole("link", { name: /add a client/i })).toHaveAttribute("href", "/clients/new");
    expect(screen.queryByRole("link", { name: /new project/i })).toBeNull();
  });
});
