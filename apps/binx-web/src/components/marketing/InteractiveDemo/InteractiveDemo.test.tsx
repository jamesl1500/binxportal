import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { recordDemoEventAction } from "@/app/(marketing)/demo/actions";

import InteractiveDemo from "./InteractiveDemo";

vi.mock("@/app/(marketing)/demo/actions", () => ({ recordDemoEventAction: vi.fn().mockResolvedValue(undefined) }));
const steps = () => vi.mocked(recordDemoEventAction).mock.calls.map(([step]) => step);

describe("InteractiveDemo", () => {
  beforeEach(() => vi.mocked(recordDemoEventAction).mockClear());

  it("counts one start and one finish, and never sends what was typed", async () => {
    const user = userEvent.setup();
    render(<InteractiveDemo />);
    expect(steps()).toEqual([]);
    expect(screen.getByRole("button", { name: /next: the proposal/i })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Request changes to Direction B, Stamp" }));
    await user.type(screen.getByLabelText("What should change?"), "Warmer red");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(screen.getByRole("button", { name: "Approve Direction A, Sprig" }));
    expect(steps()).toEqual(["started"]);

    await user.click(screen.getByRole("button", { name: /next: the proposal/i }));
    expect(screen.getByRole("heading", { name: /proposal: packaging/i })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Sign the proposal" })).toBeDisabled();
    await user.type(screen.getByLabelText("Type any name to sign"), "Robin Fennel");
    await user.click(screen.getByRole("button", { name: "Sign the proposal" }));

    expect(screen.getByText("Robin Fennel approved Direction A, Sprig")).toBeInTheDocument();
    expect(screen.getByText("Robin Fennel requested changes on Direction B, Stamp")).toBeInTheDocument();
    expect(steps()).toEqual(["started", "finished"]);
    expect(JSON.stringify(vi.mocked(recordDemoEventAction).mock.calls)).not.toMatch(/Robin|Warmer/);

    await user.click(screen.getByRole("button", { name: "Start again" }));
    expect(screen.getByRole("button", { name: "Approve Direction A, Sprig" })).toBeInTheDocument();
  });
});
