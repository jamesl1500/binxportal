import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: vi.fn(() => "/portal") }));
vi.mock("@/lib/uploads", async (original) => ({
  ...(await original<typeof import("@/lib/uploads")>()),
  useUploads: vi.fn(() => []),
}));

import { usePathname } from "next/navigation";

import { portalUploads, useUploads, type Upload } from "@/lib/uploads";

import UploadTray from "./UploadTray";

const upload = (over: Partial<Upload>): Upload => ({ id: "u", target: portalUploads("p1"), name: "a", size: 100, sent: 0, status: "waiting", ...over });

describe("UploadTray", () => {
  it("follows uploads around the portal, except on their own page", () => {
    vi.mocked(useUploads).mockReturnValue([
      upload({ id: "1", status: "uploading", sent: 50 }),
      upload({ id: "2" }),
      upload({ id: "3", status: "done" }),
    ]);
    const { rerender, container } = render(<UploadTray />);
    expect(screen.getByText("Uploading 2 files")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "25");
    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute("href", "/portal/projects/p1/files");

    vi.mocked(usePathname).mockReturnValue("/portal/projects/p1/files");
    rerender(<UploadTray />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says when one didn't make it, and nothing when all did", () => {
    vi.mocked(usePathname).mockReturnValue("/portal");
    vi.mocked(useUploads).mockReturnValue([upload({ status: "failed" })]);
    const { unmount } = render(<UploadTray />);
    expect(screen.getByText("1 file didn't upload")).toBeInTheDocument();
    unmount();
    vi.mocked(useUploads).mockReturnValue([upload({ status: "done" })]);
    expect(render(<UploadTray />).container).toBeEmptyDOMElement();
  });
});
