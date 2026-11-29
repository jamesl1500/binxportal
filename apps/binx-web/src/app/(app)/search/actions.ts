/**
 * actions.ts - Global search
 *
 * Server actions behind the header's search box (components/search/
 * GlobalSearch). No page of its own, the same way notifications/actions.ts
 * backs the bell. Neither throws: a failed search returns an error string the
 * box shows inline, and a failed interpretation is just "nothing extra".
 *
 * @module apps/binx-web/src/app/(app)/search/actions.ts
 * @author Binx Portal
 */
"use server";

import { AuthApiError } from "@/lib/auth";
import {
  type InterpretedResults,
  type SearchResults,
  interpretSearch,
  searchAgency,
} from "@/lib/search";

export interface SearchActionResult {
  error?: string;
  results?: SearchResults;
}

export async function searchAction(
  agencyId: string,
  query: string,
): Promise<SearchActionResult> {
  try {
    return { results: await searchAgency(agencyId, query) };
  } catch (error) {
    if (error instanceof AuthApiError) {
      return { error: error.message };
    }
    return { error: "Search isn't available right now" };
  }
}

export async function interpretSearchAction(
  agencyId: string,
  query: string,
): Promise<InterpretedResults | null> {
  try {
    return await interpretSearch(agencyId, query);
  } catch {
    return null;
  }
}
