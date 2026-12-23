/**
 * page.tsx - Portal Project Files
 *
 * Where a client adds photos, videos and documents for the team, and finds
 * what they've added. The agency's own files are never listed here.
 *
 * @module apps/binx-web/src/app/(portal)/portal/projects/[projectId]/files/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AuthApiError } from "@/lib/auth";
import { getPortalContext, getPortalFiles } from "@/lib/portal";
import PortalFiles from "@/components/portal/PortalFiles/PortalFiles";

export const metadata: Metadata = { title: "Files" };

interface PortalFilesPageProps {
  params: Promise<{ projectId: string }>;
}

const PortalFilesPage = async ({ params }: PortalFilesPageProps) => {
  const { projectId } = await params;

  let added, context;
  try {
    [added, context] = await Promise.all([
      getPortalFiles(projectId),
      getPortalContext(),
    ]);
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) {
      notFound();
    }
    throw error;
  }

  return (
    <PortalFiles
      projectId={projectId}
      files={added.files}
      maxFileBytes={added.max_file_bytes}
      agencyName={context?.agency.name ?? "the team"}
    />
  );
};

export default PortalFilesPage;
