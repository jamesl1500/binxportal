/**
 * contracts.ts
 *
 * Server-only helpers for binx-api's `/agencies/{agencyId}/contracts/*`
 * (authenticated, staff-side) and `/contracts/public/*` (unauthenticated,
 * token-scoped) endpoints. Contracts are the simpler sibling of proposals:
 * a title, free-form content, and the e-sign flow built on the shared
 * esign engine — no pricing, packages or deposit.
 *
 * @module apps/binx-web/src/lib/contracts.ts
 * @author Binx Portal
 */
import axios from "axios";

import { api } from "@/lib/api";
import type { Schemas } from "@/lib/api-types";
import { AuthApiError, extractDetailMessage, getAccessToken } from "@/lib/auth";

async function authHeader(): Promise<{ Authorization: string }> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new AuthApiError("Not authenticated", 401);
  }
  return { Authorization: `Bearer ${accessToken}` };
}

function apiError(error: unknown, fallback: string): AuthApiError | unknown {
  if (axios.isAxiosError(error) && error.response) {
    return new AuthApiError(
      extractDetailMessage(error.response.data, fallback),
      error.response.status,
    );
  }
  return error;
}

// ---- Types ----

export type Contract = Schemas["ContractRead"];
export type ContractDetail = Schemas["ContractDetailRead"];
export type ContractPublic = Schemas["ContractPublicRead"];
export type ContractAttachment = Schemas["ContractAttachmentRead"];
export type ContractEvent = Schemas["ContractEventRead"];
export type ContractCertificate = Schemas["ContractCertificateRead"];

export interface ContractInput {
  leadId: string | null;
  clientId: string | null;
  title: string;
  recipientName: string | null;
  recipientEmail: string | null;
  content: string | null;
  validUntil: string | null;
  requiresCountersign?: boolean;
  templateId?: string | null;
  sourceProposalId?: string | null;
}

export function toPayload(input: ContractInput) {
  return {
    lead_id: input.leadId,
    client_id: input.clientId,
    title: input.title,
    recipient_name: input.recipientName,
    recipient_email: input.recipientEmail,
    content: input.content,
    valid_until: input.validUntil,
    requires_countersign: input.requiresCountersign ?? false,
    template_id: input.templateId || null,
    source_proposal_id: input.sourceProposalId || null,
  };
}

// ---- Staff (authenticated) ----

export interface ContractFilter {
  leadId?: string;
  clientId?: string;
  status?: string;
}

export async function getContracts(
  agencyId: string,
  filter: ContractFilter = {},
): Promise<Contract[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<Contract[]>(
      `/agencies/${agencyId}/contracts`,
      {
        headers,
        params: {
          lead_id: filter.leadId,
          client_id: filter.clientId,
          status: filter.status,
        },
      },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to load contracts");
  }
}

export async function getContract(
  agencyId: string,
  contractId: string,
): Promise<ContractDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<ContractDetail>(
      `/agencies/${agencyId}/contracts/${contractId}`,
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to load contract");
  }
}

export async function createContract(
  agencyId: string,
  input: ContractInput,
): Promise<ContractDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<ContractDetail>(
      `/agencies/${agencyId}/contracts`,
      toPayload(input),
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to create contract");
  }
}

export async function updateContract(
  agencyId: string,
  contractId: string,
  input: ContractInput,
): Promise<ContractDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.patch<ContractDetail>(
      `/agencies/${agencyId}/contracts/${contractId}`,
      toPayload(input),
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to update contract");
  }
}

export async function deleteContract(
  agencyId: string,
  contractId: string,
): Promise<void> {
  const headers = await authHeader();
  try {
    await api.delete(`/agencies/${agencyId}/contracts/${contractId}`, {
      headers,
    });
  } catch (error) {
    throw apiError(error, "Unable to delete contract");
  }
}

export async function sendContract(
  agencyId: string,
  contractId: string,
  recipientEmail: string | null,
): Promise<ContractDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<ContractDetail>(
      `/agencies/${agencyId}/contracts/${contractId}/send`,
      { recipient_email: recipientEmail },
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to send contract");
  }
}

export async function getContractEvents(
  agencyId: string,
  contractId: string,
): Promise<ContractEvent[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<ContractEvent[]>(
      `/agencies/${agencyId}/contracts/${contractId}/events`,
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to load the contract's history");
  }
}

export async function getContractCertificate(
  agencyId: string,
  contractId: string,
): Promise<ContractCertificate> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<ContractCertificate>(
      `/agencies/${agencyId}/contracts/${contractId}/certificate`,
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "This signing certificate isn't available");
  }
}

/**
 * `POST /agencies/{agencyId}/contracts/{contractId}/countersign`: the
 * agency's signature after the client's. Owners/admins only; needs consent
 * and the fingerprint of the version the client signed.
 */
export async function countersignContract(
  agencyId: string,
  contractId: string,
  consent: boolean,
  documentHash: string | null,
): Promise<ContractDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<ContractDetail>(
      `/agencies/${agencyId}/contracts/${contractId}/countersign`,
      { consent, document_hash: documentHash },
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to countersign this contract");
  }
}

/**
 * `POST /agencies/{agencyId}/proposals/{proposalId}/convert-to-contract`:
 * a new draft Contract carrying the proposal's scope, for the agency to
 * send under its own, separate e-signature.
 */
export async function convertProposalToContract(
  agencyId: string,
  proposalId: string,
): Promise<ContractDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<ContractDetail>(
      `/agencies/${agencyId}/proposals/${proposalId}/convert-to-contract`,
      undefined,
      { headers },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to convert this proposal to a contract");
  }
}

// ---- Public (unauthenticated, token-scoped) ----

export async function getPublicContract(token: string): Promise<ContractPublic> {
  try {
    const { data } = await api.get<ContractPublic>(`/contracts/public/${token}`);
    return data;
  } catch (error) {
    throw apiError(error, "This contract link is invalid or has expired");
  }
}

export async function signPublicContract(
  token: string,
  signerName: string,
  signerEmail: string,
  consent: boolean,
  documentHash: string | null,
): Promise<ContractPublic> {
  try {
    const { data } = await api.post<ContractPublic>(
      `/contracts/public/${token}/sign`,
      {
        signer_name: signerName,
        signer_email: signerEmail,
        consent,
        document_hash: documentHash,
      },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to sign this contract");
  }
}

export async function declinePublicContract(
  token: string,
  reason: string | null,
): Promise<ContractPublic> {
  try {
    const { data } = await api.post<ContractPublic>(
      `/contracts/public/${token}/decline`,
      { reason },
    );
    return data;
  } catch (error) {
    throw apiError(error, "Unable to decline this contract");
  }
}

export async function getPublicContractCertificate(
  token: string,
): Promise<ContractCertificate> {
  try {
    const { data } = await api.get<ContractCertificate>(
      `/contracts/public/${token}/certificate`,
    );
    return data;
  } catch (error) {
    throw apiError(error, "This signing certificate isn't available");
  }
}

// ---- Display helpers ----

export function contractStatusLabel(status: string): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "sent":
      return "Sent";
    case "viewed":
      return "Viewed";
    case "awaiting_countersign":
      return "Awaiting countersignature";
    case "signed":
      return "Signed";
    case "declined":
      return "Declined";
    case "expired":
      return "Expired";
    default:
      return status;
  }
}
