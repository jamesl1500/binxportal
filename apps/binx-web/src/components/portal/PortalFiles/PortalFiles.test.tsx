import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/(portal)/portal/projects/[projectId]/files/actions", () => ({
  deletePortalFileAction: vi.fn(async () => ({})),
  refreshPortalFilesAction: vi.fn(async () => {}),
}));
vi.mock("@/lib/uploads", async (original) => ({
  ...(await original<typeof import("@/lib/uploads")>()),
  useProjectUploads: vi.fn(),
  addUploads: vi.fn(),
  removeUpload: vi.fn(),
  retryUpload: vi.fn(),
  canRetry: vi.fn(() => true),
}));

import { toast } from "sonner";

import { deletePortalFileAction } from "@/app/(portal)/portal/projects/[projectId]/files/actions";
import { PortalPreviewProvider } from "@/components/portal/PortalPreview/PortalPreviewProvider";
import type { PortalFile } from "@/lib/portal";
import { addUploads, portalUploads, removeUpload, retryUpload, useProjectUploads, type Upload } from "@/lib/uploads";

import PortalFiles from "./PortalFiles";

const file = (over: Partial<PortalFile> = {}): PortalFile => ({
  id: "f1",
  file_name: "beach.mp4",
  mime_type: "video/mp4",
  size: 2048,
  uploaded_by_name: "Casey Client",
  is_mine: true,
  created_at: "2027-01-05T10:00:00Z",
  ...over,
});
const upload = (over: Partial<Upload> = {}): Upload => ({
  id: "u1",
  target: portalUploads("p1"),
  name: "big.mov",
  size: 1000,
  sent: 420,
  status: "uploading",
  ...over,
});
const page = (files: PortalFile[]) => <PortalFiles projectId="p1" files={files} maxFileBytes={1024 ** 3} agencyName="Pixel Forge" />;
const uploading = (...pending: Upload[]) =>
  vi.mocked(useProjectUploads).mockImplementation((_target, files) => ({ pending, files, isUploading: pending.length > 0 }));

beforeEach(() => {
  vi.clearAllMocks();
  uploading();
});

describe("PortalFiles", () => {
  it("adds several chosen files at once", async () => {
    render(page([]));
    const chosen = [new File(["a"], "a.png"), new File(["b"], "b.pdf")];
    fireEvent.change(screen.getByLabelText("Files to send"), { target: { files: chosen } });
    expect(addUploads).toHaveBeenCalledWith(portalUploads("p1"), chosen);
    expect(screen.getByText(/up to 1 GB each/)).toBeInTheDocument();
  });

  it("takes dropped files, and explains that folders can't be", () => {
    render(page([]));
    const photo = new File(["a"], "a.png");
    fireEvent.drop(screen.getByRole("region", { name: "Send files to Pixel Forge" }), {
      dataTransfer: {
        items: [
          { kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => new File([], "folder") },
          { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => photo },
          { kind: "string" },
        ],
      },
    });
    expect(addUploads).toHaveBeenCalledWith(portalUploads("p1"), [photo]);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Folders can't be added"));
  });

  it("shows how far along each upload is, and what to do about one that failed", async () => {
    uploading(
      upload(),
      upload({ id: "u2", name: "broken.mov", status: "failed", error: "The connection dropped." }),
    );
    render(page([]));
    expect(screen.getByRole("progressbar", { name: "Uploading big.mov" })).toHaveAttribute("value", "42");
    expect(screen.getByRole("alert")).toHaveTextContent("The connection dropped.");
    await userEvent.click(screen.getByRole("button", { name: "Try broken.mov again" }));
    expect(retryUpload).toHaveBeenCalledWith("u2");
    await userEvent.click(screen.getByRole("button", { name: "Cancel big.mov" }));
    expect(removeUpload).toHaveBeenCalledWith("u1");
  });

  it("plays a video in the page, and says so when the browser can't", async () => {
    render(page([file()]));
    await userEvent.click(screen.getByRole("button", { name: "beach.mp4" }));
    const video = await screen.findByLabelText("beach.mp4", { selector: "video" });
    expect(video).toHaveAttribute("src", "/api/portal/projects/p1/files/f1");
    fireEvent.error(video);
    expect(screen.getByText(/browser can't show this file/)).toBeInTheDocument();
  });

  it("lets people remove only what they added themselves", async () => {
    render(page([file(), file({ id: "f2", file_name: "riley.pdf", mime_type: "application/pdf", is_mine: false, uploaded_by_name: "Riley" })]));
    expect(screen.queryByRole("button", { name: "Remove riley.pdf" })).toBeNull();
    expect(screen.getByText(/· Riley/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove beach.mp4" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove file" }));
    await waitFor(() => expect(deletePortalFileAction).toHaveBeenCalledWith("p1", "f1"));
  });

  it("is read-only in a staff preview", () => {
    render(
      <PortalPreviewProvider value={{ clientId: "c", clientName: "N", contactId: null, contactName: "C", staffName: "S", contacts: [] }}>
        {page([])}
      </PortalPreviewProvider>,
    );
    expect(screen.getByRole("button", { name: "Choose files" })).toBeDisabled();
    fireEvent.drop(screen.getByRole("region", { name: "Send files to Pixel Forge" }), { dataTransfer: { items: [] } });
    expect(addUploads).not.toHaveBeenCalled();
  });
});
