/**
 * actions.ts - Proposals
 *
 * Server actions for the proposals pages — plain authenticated mutations (no
 * session cookies change), calling binx-api directly via `lib/proposals.ts`.
 * Every action returns `{ error?, ... }`, the same shape the invoicing
 * actions use.
 *
 * @module apps/binx-web/src/app/(app)/proposals/actions.ts
 * @author Binx Portal
 */
"use server";

import { queueAnalyticsEvent } from "@/lib/analytics-server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { AuthApiError } from "@/lib/auth";
import {
  countersignProposal,
  retryProposalAcceptance,
  createProposal,
  deleteProposal,
  deleteProposalAttachment,
  type ProposalAttachment,
  type ProposalDetail,
  type ProposalInput,
  sendProposal,
  updateProposal,
  uploadProposalAttachment,
} from "@/lib/proposals";

function errorResult(error: unknown, fallback: string): { error: string } {
  if (error instanceof AuthApiError) {
    return { error: error.message };
  }
  return { error: fallback };
}

export interface ProposalActionResult {
  error?: string;
  proposal?: ProposalDetail;
}

export async function createProposalAction(
  agencyId: string,
  input: ProposalInput,
): Promise<ProposalActionResult> {
  try {
    const proposal = await createProposal(agencyId, input);
    await queueAnalyticsEvent("proposal_created");
    return { proposal };
  } catch (error) {
    return errorResult(error, "Unable to create proposal");
  }
}

export async function updateProposalAction(
  agencyId: string,
  proposalId: string,
  input: ProposalInput,
): Promise<ProposalActionResult> {
  try {
    return { proposal: await updateProposal(agencyId, proposalId, input) };
  } catch (error) {
    return errorResult(error, "Unable to update proposal");
  }
}

export async function deleteProposalAction(
  agencyId: string,
  proposalId: string,
): Promise<{ error?: string }> {
  try {
    await deleteProposal(agencyId, proposalId);
  } catch (error) {
    return errorResult(error, "Unable to delete proposal");
  }
  redirect("/proposals");
}

export async function sendProposalAction(
  agencyId: string,
  proposalId: string,
  recipientEmail: string | null,
): Promise<ProposalActionResult> {
  try {
    const proposal = await sendProposal(agencyId, proposalId, recipientEmail);
    await queueAnalyticsEvent("proposal_sent");
    refresh();
    return { proposal };
  } catch (error) {
    return errorResult(error, "Unable to send proposal");
  }
}

export interface AttachmentActionResult {
  error?: string;
  attachment?: ProposalAttachment;
}

/** Takes FormData (a `file` entry) because a File can't cross into a
 * server action any other way. */
export async function uploadProposalAttachmentAction(
  agencyId: string,
  proposalId: string,
  formData: FormData,
): Promise<AttachmentActionResult> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a file to attach" };
  }
  try {
    const attachment = await uploadProposalAttachment(
      agencyId,
      proposalId,
      file,
    );
    refresh();
    return { attachment };
  } catch (error) {
    return errorResult(error, "Unable to attach that file");
  }
}

export async function deleteProposalAttachmentAction(
  agencyId: string,
  proposalId: string,
  attachmentId: string,
): Promise<{ error?: string }> {
  try {
    await deleteProposalAttachment(agencyId, proposalId, attachmentId);
    refresh();
    return {};
  } catch (error) {
    return errorResult(error, "Unable to remove that file");
  }
}

export async function countersignProposalAction(
  agencyId: string,
  proposalId: string,
  consent: boolean,
  documentHash: string | null,
): Promise<ProposalActionResult> {
  try {
    const proposal = await countersignProposal(
      agencyId,
      proposalId,
      consent,
      documentHash,
    );
    refresh();
    return { proposal };
  } catch (error) {
    return errorResult(error, "Unable to countersign this proposal");
  }
}

export async function retryProposalAcceptanceAction(
  agencyId: string,
  proposalId: string,
): Promise<ProposalActionResult> {
  try {
    const proposal = await retryProposalAcceptance(agencyId, proposalId);
    refresh();
    return { proposal };
  } catch (error) {
    return errorResult(error, "Unable to finish setting this client up");
  }
}
