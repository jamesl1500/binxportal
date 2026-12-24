/**
 * client-access.ts
 *
 * Server-only helpers for binx-api's staff endpoints on a client's shared
 * accounts (`/agencies/{agencyId}/clients/{clientId}/access`). Every change
 * answers with the whole list.
 *
 * @module apps/binx-web/src/lib/client-access.ts
 * @author Binx Portal
 */
import axios from "axios";

import { api } from "@/lib/api";
import { AuthApiError, extractDetailMessage, getAccessToken } from "@/lib/auth";
import type {
  AccessItem,
  AccessItemInput,
  AccessItemUpdate,
  AccessPlatform,
} from "@/lib/client-access-client";

async function request<T>(
  method: "get" | "post" | "patch" | "delete",
  url: string,
  fallback: string,
  data?: unknown,
): Promise<T> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new AuthApiError("Not authenticated", 401);
  }
  try {
    const response = await api.request<T>({
      method,
      url,
      data,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return response.data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      throw new AuthApiError(
        extractDetailMessage(error.response.data, fallback),
        error.response.status,
      );
    }
    throw error;
  }
}

const base = (agencyId: string, clientId: string) =>
  `/agencies/${agencyId}/clients/${clientId}/access`;

export const getAccessPlatforms = (agencyId: string) =>
  request<AccessPlatform[]>(
    "get",
    `/agencies/${agencyId}/access-platforms`,
    "Unable to load the list of platforms",
  );

export const getClientAccess = (agencyId: string, clientId: string) =>
  request<AccessItem[]>(
    "get",
    base(agencyId, clientId),
    "Unable to load this client's accounts",
  );

export const requestClientAccess = (
  agencyId: string,
  clientId: string,
  items: AccessItemInput[],
) =>
  request<AccessItem[]>(
    "post",
    base(agencyId, clientId),
    "Unable to send the request",
    { items },
  );

export const updateClientAccess = (
  agencyId: string,
  clientId: string,
  itemId: string,
  input: AccessItemUpdate,
) =>
  request<AccessItem[]>(
    "patch",
    `${base(agencyId, clientId)}/${itemId}`,
    "Unable to save these details",
    input,
  );

export const confirmClientAccess = (
  agencyId: string,
  clientId: string,
  itemId: string,
) =>
  request<AccessItem[]>(
    "post",
    `${base(agencyId, clientId)}/${itemId}/confirm`,
    "Unable to confirm this access",
  );

export const sendBackClientAccess = (
  agencyId: string,
  clientId: string,
  itemId: string,
  note: string,
) =>
  request<AccessItem[]>(
    "post",
    `${base(agencyId, clientId)}/${itemId}/send-back`,
    "Unable to send this back",
    { note },
  );

export const remindClientAccess = (agencyId: string, clientId: string) =>
  request<AccessItem[]>(
    "post",
    `${base(agencyId, clientId)}/remind`,
    "Unable to send the reminder",
  );

export const requestClientAccessRemoval = (
  agencyId: string,
  clientId: string,
  itemIds: string[],
) =>
  request<AccessItem[]>(
    "post",
    `${base(agencyId, clientId)}/request-removal`,
    "Unable to ask for this",
    { item_ids: itemIds },
  );

export const markClientAccessRemoved = (
  agencyId: string,
  clientId: string,
  itemId: string,
) =>
  request<AccessItem[]>(
    "post",
    `${base(agencyId, clientId)}/${itemId}/removed`,
    "Unable to mark this as removed",
  );

export const deleteClientAccess = (
  agencyId: string,
  clientId: string,
  itemId: string,
) =>
  request<AccessItem[]>(
    "delete",
    `${base(agencyId, clientId)}/${itemId}`,
    "Unable to delete this",
  );
