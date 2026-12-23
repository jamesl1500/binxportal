import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { PortalProject } from "@/lib/portal";

import SendFilesButton from "./SendFilesButton";

const project = (id: string, status = "active") => ({ id, name: `Project ${id}`, status }) as PortalProject;

describe("SendFilesButton", () => {
  it("goes straight there with one project, and isn't there with none", () => {
    const { rerender, container } = render(<SendFilesButton projects={[project("1"), project("2", "archived")]} />);
    expect(screen.getByRole("link", { name: "Send files" })).toHaveAttribute("href", "/portal/projects/1/files");
    rerender(<SendFilesButton projects={[project("2", "archived")]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks which project when there are several", async () => {
    render(<SendFilesButton projects={[project("1"), project("2")]} />);
    await userEvent.click(screen.getByRole("button", { name: "Send files" }));
    expect(await screen.findByRole("dialog", { name: "Which project are they for?" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Project 2" })).toHaveAttribute("href", "/portal/projects/2/files");
  });
});
