/**
 * actions.ts - Approval link (public)
 *
 * The client's answer from an approval link. No session: the token alone
 * scopes it, same as the page.
 *
 * @module apps/binx-web/src/app/approvals/public/actions.ts
 * @author Binx Portal
 */
"use server";

import { decidePublicApproval, type PublicApproval, type PublicApprovalDecision } from "@/lib/approval-links";
import { AuthApiError } from "@/lib/auth";

export async function decideApprovalAction(
  token: string,
  decision: PublicApprovalDecision,
): Promise<{ approval?: PublicApproval; error?: string }> {
  if (decision.name.trim() === "") return { error: "Enter your name first" };
  try {
    return { approval: await decidePublicApproval(token, decision) };
  } catch (error) {
    return { error: error instanceof AuthApiError ? error.message : "Unable to send your answer" };
  }
}
