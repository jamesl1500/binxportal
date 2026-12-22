/**
 * admin-funnel.ts - the signup funnel report for the Binx team.
 *
 * @module apps/binx-web/src/lib/admin-funnel.ts
 */
import { api } from "@/lib/api";
import { AuthApiError, getAccessToken } from "@/lib/auth";

export interface FunnelReport {
  days: number;
  demo_started: number;
  demo_finished: number;
  steps: { key: string; label: string; count: number }[];
  sources: { source: string; views: number; signups: number }[];
}

export async function getFunnelReport(days: number): Promise<FunnelReport> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new AuthApiError("Not authenticated", 401);
  }
  const { data } = await api.get<FunnelReport>("/admin/funnel", {
    params: { days },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return data;
}
