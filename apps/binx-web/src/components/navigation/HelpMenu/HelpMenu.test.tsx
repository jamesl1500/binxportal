import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockedOpenTour = vi.fn();
const mockedOpenFeedback = vi.fn();
vi.mock("@/components/tutorial/TutorialProvider/TutorialProvider", () => ({
  useTutorial: () => ({ openTour: mockedOpenTour }),
}));
vi.mock("@/components/feedback/FeedbackProvider/FeedbackProvider", () => ({
  useOptionalFeedback: () => ({ openFeedback: mockedOpenFeedback }),
}));

import HelpMenu from "./HelpMenu";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("HelpMenu", () => {
  it("names both actions in words: the guided tour and sharing feedback", async () => {
    const user = userEvent.setup();
    render(<HelpMenu />);

    await user.click(screen.getByRole("button", { name: "Help" }));
    expect(await screen.findByRole("menuitem", { name: /guided tour/i })).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: /share feedback/i }));
    expect(mockedOpenFeedback).toHaveBeenCalledOnce();
    expect(mockedOpenTour).not.toHaveBeenCalled();
  });

  it("starts the guided tour", async () => {
    const user = userEvent.setup();
    render(<HelpMenu />);

    await user.click(screen.getByRole("button", { name: "Help" }));
    await user.click(await screen.findByRole("menuitem", { name: /guided tour/i }));
    expect(mockedOpenTour).toHaveBeenCalledOnce();
  });
});
