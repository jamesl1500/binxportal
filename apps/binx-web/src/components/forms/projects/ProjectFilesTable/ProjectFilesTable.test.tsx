import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/projects/[projectId]/actions", () => ({
  refreshProjectFilesAction: vi.fn(async () => {}),
  deleteProjectFileAction: vi.fn(),
}));
vi.mock("@/lib/uploads", async (original) => ({
  ...(await original<typeof import("@/lib/uploads")>()),
  addUploads: vi.fn(),
  useProjectUploads: vi.fn(),
}));

import { deleteProjectFileAction } from "@/app/(app)/projects/[projectId]/actions";
import type { ProjectFile } from "@/lib/projects";
import { addUploads, staffUploads, useProjectUploads, type Upload } from "@/lib/uploads";

import ProjectFilesTable from "./ProjectFilesTable";

const mockedDelete = vi.mocked(deleteProjectFileAction);

const files: ProjectFile[] = [
  {
    id: "file-brief",
    project_id: "project-1",
    file_name: "brief.pdf",
    mime_type: "application/pdf",
    size: 2048,
    uploaded_by_name: "Jane Doe",
    source_task_id: null,
    source_task_title: null,
    from_client: false,
    created_at: "2026-01-15T00:00:00Z",
  },
  {
    id: "file-logo",
    project_id: "project-1",
    file_name: "logo.png",
    mime_type: "image/png",
    size: 512,
    uploaded_by_name: "Ada Lovelace",
    source_task_id: null,
    source_task_title: null,
    from_client: false,
    created_at: "2026-03-01T00:00:00Z",
  },
];

const taskFile: ProjectFile = {
  id: "file-mockup",
  project_id: "project-1",
  file_name: "mockup.png",
  mime_type: "image/png",
  size: 4096,
  uploaded_by_name: "Ada Lovelace",
  source_task_id: "task-7",
  source_task_title: "Design the hero",
  from_client: false,
  created_at: "2026-04-01T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useProjectUploads).mockImplementation((_target, files) => ({ pending: [], files, isUploading: false }));
});

describe("ProjectFilesTable", () => {
  it("lists files with a human type, size, uploader, and a download link", () => {
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={files} />);

    expect(screen.getByText("brief.pdf")).toBeInTheDocument();
    expect(screen.getByText("PDF")).toBeInTheDocument();
    expect(screen.getByText("PNG image")).toBeInTheDocument();
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download brief.pdf" })).toHaveAttribute(
      "href",
      "/api/projects/agency-1/project-1/files/file-brief",
    );
  });

  it("shows the empty state when there are no files", () => {
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={[]} />);

    expect(screen.getByText("No files yet")).toBeInTheDocument();
  });

  it("filters by search across name, type, and uploader", async () => {
    const user = userEvent.setup();
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={files} />);

    await user.type(screen.getByLabelText("Search files"), "logo");

    expect(screen.getByText("logo.png")).toBeInTheDocument();
    expect(screen.queryByText("brief.pdf")).not.toBeInTheDocument();
  });

  it("sorts by size when the Size header is clicked", async () => {
    const user = userEvent.setup();
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={files} />);

    const firstFileName = () => within(screen.getAllByRole("row")[1]).getAllByRole("cell")[0].textContent;

    await user.click(screen.getByRole("button", { name: /size/i })); // desc: largest first
    expect(firstFileName()).toBe("brief.pdf");

    await user.click(screen.getByRole("button", { name: /size/i })); // asc: smallest first
    expect(firstFileName()).toBe("logo.png");
  });

  it("sends the chosen files up, and shows how they're doing", async () => {
    const target = staffUploads("agency-1", "project-1");
    const failed: Upload = { id: "u1", target, name: "film.mov", size: 9, sent: 0, status: "failed", error: "Files can be up to 100 MB" };
    vi.mocked(useProjectUploads).mockReturnValue({ pending: [failed], files: [], isUploading: false });
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={[]} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Files can be up to 100 MB");

    const chosen = [new File(["a"], "notes.txt"), new File(["b"], "film.mov")];
    await userEvent.setup().upload(screen.getByLabelText("Upload files"), chosen);
    expect(addUploads).toHaveBeenCalledWith(target, chosen);
  });

  it("says what the plan allows, and what's used when there's a total", () => {
    const table = (maxBytes: number | null, maxFileBytes: number) => (
      <ProjectFilesTable agencyId="agency-1" projectId="project-1" files={[]} allowance={{ maxFileBytes, maxBytes, usedBytes: 340 * 1024 ** 2 }} />
    );
    const { rerender } = render(table(2 * 1024 ** 3, 100 * 1024 ** 2));
    expect(screen.getByText("Up to 100 MB a file. 340.0 MB of 2 GB used across your projects.")).toBeInTheDocument();
    rerender(table(null, 1024 ** 3));
    expect(screen.getByText("Up to 1 GB a file.")).toBeInTheDocument();
  });

  it("badges a task attachment and blocks deleting it from the project files table", async () => {
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={[...files, taskFile]} />);

    expect(screen.getByText("mockup.png")).toBeInTheDocument();
    expect(screen.getByText(/Task · Design the hero/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete mockup.png" })).toBeDisabled();
  });

  it("badges what the client sent, finds it by that, and previews it", async () => {
    const user = userEvent.setup();
    const video = { ...files[1], id: "file-video", file_name: "beach.mp4", mime_type: "video/mp4", from_client: true };
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={[...files, video]} />);
    expect(screen.getAllByText("From client")).toHaveLength(1);

    await user.type(screen.getByLabelText("Search files"), "from client");
    expect(screen.queryByText("logo.png")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "beach.mp4" }));
    expect(await screen.findByLabelText("beach.mp4", { selector: "video" })).toHaveAttribute(
      "src",
      "/api/projects/agency-1/project-1/files/file-video",
    );
  });

  it("finds a task attachment by searching the task name", async () => {
    const user = userEvent.setup();
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={[...files, taskFile]} />);

    await user.type(screen.getByLabelText("Search files"), "hero");

    expect(screen.getByText("mockup.png")).toBeInTheDocument();
    expect(screen.queryByText("brief.pdf")).not.toBeInTheDocument();
  });

  it("deletes a file after confirmation", async () => {
    mockedDelete.mockResolvedValueOnce({});
    const user = userEvent.setup();
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={files} />);

    await user.click(screen.getByRole("button", { name: "Delete brief.pdf" }));

    expect(await screen.findByRole("alertdialog", { name: "Delete brief.pdf?" })).toBeInTheDocument();
    expect(mockedDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete file" }));

    await waitFor(() => expect(mockedDelete).toHaveBeenCalledWith("agency-1", "project-1", "file-brief"));
  });

  it("keeps the file when the delete is cancelled", async () => {
    const user = userEvent.setup();
    render(<ProjectFilesTable agencyId="agency-1" projectId="project-1" files={files} />);

    await user.click(screen.getByRole("button", { name: "Delete brief.pdf" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(mockedDelete).not.toHaveBeenCalled();
  });
});
