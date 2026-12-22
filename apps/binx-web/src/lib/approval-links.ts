/**
 * approval-links.ts
 *
 * Server-only helpers for approval links: a client signs off a canvas card
 * (or a column of them) at `/approvals/public?token=...` with no account.
 * Staff create and turn off a card's link; the public calls carry no
 * session, only the token. See binx-api's boards/approval_links.py.
 *
 * @module apps/binx-web/src/lib/approval-links.ts
 * @author Binx Portal
 */
import axios from "axios";

import { api } from "@/lib/api";
import type { Schemas } from "@/lib/api-types";
import { AuthApiError, extractDetailMessage, getAccessToken } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip";
import { apiPath } from "@/lib/file-proxy";

export type ApprovalLink = Schemas["ApprovalLinkRead"];
export type PublicApproval = Schemas["PublicApprovalRead"];
export type PublicApprovalCard = Schemas["PublicApprovalCard"];
export type PublicApprovalDecision = Schemas["PublicApprovalDecision"];

function apiError(error: unknown, fallback: string): Error {
  if (axios.isAxiosError(error) && error.response) {
    return new AuthApiError(extractDetailMessage(error.response.data, fallback), error.response.status);
  }
  return error instanceof Error ? error : new Error(fallback);
}

async function authHeader() {
  const token = await getAccessToken();
  if (!token) throw new AuthApiError("Not authenticated", 401);
  return { Authorization: `Bearer ${token}` };
}

const linkPath = (agencyId: string, projectId: string, itemId: string) =>
  apiPath`/agencies/${agencyId}/projects/${projectId}/canvas/items/${itemId}/approval/link`;

/** The card's link, sending the card for review first if it isn't out yet. */
export async function createApprovalLink(
  agencyId: string,
  projectId: string,
  itemId: string,
): Promise<ApprovalLink> {
  const headers = await authHeader();
  try {
    return (await api.post<ApprovalLink>(linkPath(agencyId, projectId, itemId), null, { headers })).data;
  } catch (error) {
    throw apiError(error, "Unable to create the link");
  }
}

export async function deleteApprovalLink(agencyId: string, projectId: string, itemId: string): Promise<void> {
  const headers = await authHeader();
  try {
    await api.delete(linkPath(agencyId, projectId, itemId), { headers });
  } catch (error) {
    throw apiError(error, "Unable to turn off the link");
  }
}

// ---- Public (the client, by link) ----

export async function getPublicApproval(token: string): Promise<PublicApproval> {
  try {
    return (await api.get<PublicApproval>(apiPath`/approvals/public/${token}`)).data;
  } catch (error) {
    throw apiError(error, "This approval link isn't available");
  }
}

export async function decidePublicApproval(token: string, decision: PublicApprovalDecision): Promise<PublicApproval> {
  try {
    const { data } = await api.post<PublicApproval>(apiPath`/approvals/public/${token}/decide`, decision, {
      headers: await clientIpHeaders(),
    });
    return data;
  } catch (error) {
    throw apiError(error, "Unable to send your answer");
  }
}
