/**
 * ProjectViewAsClient.tsx
 *
 * The project header's "View as client": opens the staff portal preview on
 * the portal's version of whichever project tab is showing — the canvas
 * (and the same nested board) from the Canvas tab, the task board from the
 * Board tab, the project page from anywhere else.
 *
 * @module apps/binx-web/src/components/portal/PortalPreview/ProjectViewAsClient.tsx
 * @author Binx Portal
 */
"use client";

import { usePathname, useSearchParams } from "next/navigation";

import ViewAsClientButton from "./ViewAsClientButton";

/** The portal page matching a staff project page. */
export function portalPathForProjectPage(
  projectId: string,
  pathname: string,
  board: string | null,
): string {
  const base = `/portal/projects/${projectId}`;
  const tab = pathname.split("/")[3];
  if (tab === "canvas") {
    return board ? `${base}/canvas?board=${encodeURIComponent(board)}` : `${base}/canvas`;
  }
  if (tab === "board") return `${base}/board`;
  return base;
}

const ProjectViewAsClient = ({
  projectId,
  clientId,
}: {
  projectId: string;
  clientId: string;
}) => {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return (
    <ViewAsClientButton
      clientId={clientId}
      to={portalPathForProjectPage(projectId, pathname, searchParams.get("board"))}
      returnTo={pathname}
    />
  );
};

export default ProjectViewAsClient;
