/**
 * actions.ts - Public Contract
 *
 * Server actions for the unauthenticated, token-scoped contract share
 * page — thin wraps around `lib/contracts.ts`'s public functions. No
 * session, no agency context; the token alone scopes every call.
 *
 * @module apps/binx-web/src/app/contracts/public/actions.ts
 * @author Binx Portal
 */
"use server";

import { refresh } from "next/cache";

import { AuthApiError } from "@/lib/auth";
import {
  declinePublicContract,
  type ContractPublic,
  signPublicContract,
} from "@/lib/contracts";

function errorResult(error: unknown, fallback: string): { error: string } {
  if (error instanceof AuthApiError) {
    return { error: error.message };
  }
  return { error: fallback };
}

export interface PublicContractActionResult {
  error?: string;
  contract?: ContractPublic;
}

export async function signPublicContractAction(
  token: string,
  signerName: string,
  signerEmail: string,
  consent: boolean,
  documentHash: string | null,
): Promise<PublicContractActionResult> {
  try {
    const contract = await signPublicContract(
      token,
      signerName,
      signerEmail,
      consent,
      documentHash,
    );
    refresh();
    return { contract };
  } catch (error) {
    return errorResult(error, "Unable to sign this contract");
  }
}

export async function declinePublicContractAction(
  token: string,
  reason: string | null,
): Promise<PublicContractActionResult> {
  try {
    const contract = await declinePublicContract(token, reason);
    refresh();
    return { contract };
  } catch (error) {
    return errorResult(error, "Unable to decline this contract");
  }
}
