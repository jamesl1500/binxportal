/**
 * actions.ts - Contracts
 *
 * Server actions for the contracts pages — plain authenticated mutations
 * (no session cookies change), calling binx-api directly via
 * `lib/contracts.ts`. Mirrors proposals/actions.ts.
 *
 * @module apps/binx-web/src/app/(app)/contracts/actions.ts
 * @author Binx Portal
 */
"use server";

import { queueAnalyticsEvent } from "@/lib/analytics-server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { AuthApiError } from "@/lib/auth";
import {
  convertProposalToContract,
  countersignContract,
  createContract,
  deleteContract,
  type ContractDetail,
  type ContractInput,
  sendContract,
  updateContract,
} from "@/lib/contracts";

function errorResult(error: unknown, fallback: string): { error: string } {
  if (error instanceof AuthApiError) {
    return { error: error.message };
  }
  return { error: fallback };
}

export interface ContractActionResult {
  error?: string;
  contract?: ContractDetail;
}

export async function createContractAction(
  agencyId: string,
  input: ContractInput,
): Promise<ContractActionResult> {
  try {
    const contract = await createContract(agencyId, input);
    await queueAnalyticsEvent("contract_created");
    return { contract };
  } catch (error) {
    return errorResult(error, "Unable to create contract");
  }
}

export async function updateContractAction(
  agencyId: string,
  contractId: string,
  input: ContractInput,
): Promise<ContractActionResult> {
  try {
    return { contract: await updateContract(agencyId, contractId, input) };
  } catch (error) {
    return errorResult(error, "Unable to update contract");
  }
}

export async function deleteContractAction(
  agencyId: string,
  contractId: string,
): Promise<{ error?: string }> {
  try {
    await deleteContract(agencyId, contractId);
  } catch (error) {
    return errorResult(error, "Unable to delete contract");
  }
  redirect("/contracts");
}

export async function sendContractAction(
  agencyId: string,
  contractId: string,
  recipientEmail: string | null,
): Promise<ContractActionResult> {
  try {
    const contract = await sendContract(agencyId, contractId, recipientEmail);
    await queueAnalyticsEvent("contract_sent");
    refresh();
    return { contract };
  } catch (error) {
    return errorResult(error, "Unable to send contract");
  }
}

export async function countersignContractAction(
  agencyId: string,
  contractId: string,
  consent: boolean,
  documentHash: string | null,
): Promise<ContractActionResult> {
  try {
    const contract = await countersignContract(
      agencyId,
      contractId,
      consent,
      documentHash,
    );
    refresh();
    return { contract };
  } catch (error) {
    return errorResult(error, "Unable to countersign this contract");
  }
}

export async function convertProposalToContractAction(
  agencyId: string,
  proposalId: string,
): Promise<ContractActionResult> {
  try {
    const contract = await convertProposalToContract(agencyId, proposalId);
    return { contract };
  } catch (error) {
    return errorResult(error, "Unable to convert this proposal to a contract");
  }
}
