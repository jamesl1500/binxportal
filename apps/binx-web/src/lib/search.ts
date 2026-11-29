/**
 * search.ts
 *
 * Server-only helpers for binx-api's `/agencies/{id}/search` endpoints, the
 * header's global search. `searchAgency` is the instant, as-you-type search;
 * `interpretSearch` reads a question-like query ("overdue invoices for
 * acme") into filters and runs them. The browser reaches both through the
 * server actions in `app/(app)/search/actions.ts`.
 *
 * @module apps/binx-web/src/lib/search.ts
 * @author Binx Portal
 */
import axios from "axios";

import { api } from "@/lib/api";
import { AuthApiError, extractDetailMessage, getAccessToken } from "@/lib/auth";
import type { InterpretedResults, SearchResults } from "@/lib/search-client";

export type {
  InterpretedResults,
  SearchHit,
  SearchKind,
  SearchResults,
} from "@/lib/search-client";

async function authHeader(): Promise<{ Authorization: string }> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new AuthApiError("Not authenticated", 401);
  }
  return { Authorization: `Bearer ${accessToken}` };
}

function rethrow(error: unknown, fallback: string): never {
  if (axios.isAxiosError(error) && error.response) {
    throw new AuthApiError(
      extractDetailMessage(error.response.data, fallback),
      error.response.status,
    );
  }
  throw error;
}

export async function searchAgency(
  agencyId: string,
  query: string,
): Promise<SearchResults> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<SearchResults>(`/agencies/${agencyId}/search`, {
      headers,
      params: { q: query },
    });
    return data;
  } catch (error) {
    rethrow(error, "Search isn't available right now");
  }
}

export async function interpretSearch(
  agencyId: string,
  query: string,
): Promise<InterpretedResults> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<InterpretedResults>(
      `/agencies/${agencyId}/search/interpret`,
      { headers, params: { q: query } },
    );
    return data;
  } catch (error) {
    rethrow(error, "Search isn't available right now");
  }
}
