/**
 * portal.ts
 *
 * Server-only helpers for the client portal — authenticated calls to
 * binx-api's `/portal/*` endpoints. A client contact holds a normal Binx
 * account; these calls are scoped server-side to the one AgencyClient they're
 * a contact for (see binx-api's require_client_contact).
 *
 * @module apps/binx-web/src/lib/portal.ts
 * @author Binx Portal
 */
import axios from "axios";
import { redirect } from "next/navigation";
import { cache } from "react";

import { api } from "@/lib/api";
import { getMyAgencies, getPendingDeletionAgencies } from "@/lib/agencies";
import type { Schemas } from "@/lib/api-types";
import { AuthApiError, extractDetailMessage, getAccessToken } from "@/lib/auth";
import type {
  Board,
  BoardComment,
  BoardItem,
  BoardItemPatch,
  BoardItemVersion,
} from "@/lib/boards-client";
import type {
  BoardReactions,
  CreateBoardItemInput,
  UploadPlacement,
} from "@/lib/boards";
import type { PortalAccessItem } from "@/lib/client-access-client";
import type { InvoiceDetail, Invoice as StaffInvoice } from "@/lib/invoicing";
import type { Meeting as StaffMeeting, Slot } from "@/lib/meetings";
import type {
  Conversation,
  ConversationDetail,
  Message,
} from "@/lib/messaging-client";
import type {
  ProposalCertificate,
  ProposalDetail,
  Proposal as StaffProposal,
} from "@/lib/proposals";
import type { KickoffDetail as StaffKickoffDetail } from "@/lib/kickoffs";
import {
  PORTAL_PREVIEW_HEADER,
  portalPreviewHeaders,
} from "@/lib/portal-preview";
import { PORTAL_PREVIEW_EXIT } from "@/lib/portal-preview-links";

export type PortalInvoice = StaffInvoice;
export type PortalInvoiceDetail = InvoiceDetail;
export type PortalMeeting = StaffMeeting;
export type PortalSlot = Slot;
export type PortalProposal = StaffProposal;
export type PortalProposalDetail = ProposalDetail;
export type PortalKickoff = StaffKickoffDetail;
export type { Conversation, ConversationDetail, Message };

export type PortalAgency = Schemas["PortalAgencyRead"];
export type PortalClientRef = Schemas["PortalClientRead"];
export type PortalContact = Schemas["PortalContactRead"];
export type PortalPreviewInfo = Schemas["PortalPreviewRead"];
export type PortalContext = Schemas["PortalContextRead"];
export type PortalProgress = Schemas["PortalProgress"];
export type PortalProject = Schemas["PortalProjectRead"];
export type PortalBoardColumn = Schemas["PortalBoardColumn"];
export type PortalProjectDetail = Schemas["PortalProjectDetailRead"];
export type PortalTask = Schemas["PortalTaskRead"];
export type PortalTaskList = Schemas["PortalTaskListRead"];
export type PortalPendingKickoff = Schemas["PortalPendingKickoffRead"];
export type PortalTeamMember = Schemas["PortalTeamMemberRead"];
export type PortalTeamProject = Schemas["PortalTeamProjectRead"];
export type PortalCheckoutConfirmation = Schemas["CheckoutConfirmRead"];
export type PortalCheckoutOutcome = PortalCheckoutConfirmation["outcome"];

export type PortalInvitationPreview = Schemas["ClientInvitationPreview"];
export type PortalAgencyMatch = Schemas["PortalAgencyMatch"];
export type PortalMeetingSettings = Schemas["PortalMeetingSettingsRead"];
export type PortalMeetingBookingInput = Schemas["PortalMeetingCreate"];

/**
 * The headers every `/portal/*` call carries: the user's token, plus — in a
 * staff member's "View portal as client" preview — the preview header, so
 * binx-api answers as the previewed client, read-only (lib/portal-preview.ts).
 */
async function authHeader(): Promise<Record<string, string>> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new AuthApiError("Not authenticated", 401);
  }
  return {
    Authorization: `Bearer ${accessToken}`,
    ...(await portalPreviewHeaders()),
  };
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

/**
 * Reads the portal membership once per request, for the two getters below.
 * `ended` is a former contact whose access is over (binx-api's 410).
 */
const loadPortalAccess = cache(
  async (): Promise<{ context: PortalContext | null; ended: boolean }> => {
    const none = { context: null, ended: false };
    let headers: Record<string, string>;
    try {
      headers = await authHeader();
    } catch {
      return none;
    }
    try {
      const { data } = await api.get<PortalContext>("/portal/context", {
        headers,
      });
      return { context: data, ended: false };
    } catch (error) {
      if (
        axios.isAxiosError(error) &&
        error.response &&
        [401, 403].includes(error.response.status)
      ) {
        return none;
      }
      if (axios.isAxiosError(error) && error.response?.status === 410) {
        return { context: null, ended: true };
      }
      // A preview binx-api won't serve any more (they've left the agency,
      // the client is gone, it went on its deletion hold): end it and go
      // back, rather than show a broken portal.
      if (
        axios.isAxiosError(error) &&
        error.response &&
        [400, 404, 423].includes(error.response.status) &&
        PORTAL_PREVIEW_HEADER in headers
      ) {
        redirect(PORTAL_PREVIEW_EXIT);
      }
      // Their agency is on its deletion hold: still a client, so not someone
      // to send to staff onboarding.
      if (axios.isAxiosError(error) && error.response?.status === 423) {
        redirect("/portal-unavailable");
      }
      rethrow(error, "Unable to load your portal");
    }
  },
);

/**
 * getPortalContext
 *
 * The signed-in user's portal membership (agency + client + contact), or
 * `null` when they aren't a client contact — the routing layer uses that to
 * decide between `/portal` and `/dashboard`.
 */
export async function getPortalContext(): Promise<PortalContext | null> {
  return (await loadPortalAccess()).context;
}

/** Whether they were a client contact but no longer are (and aren't staff). */
export async function hasPortalAccessEnded(): Promise<boolean> {
  return (await loadPortalAccess()).ended;
}

// The list getters (projects, invoices, proposals, meetings, conversations)
// are `cache()`-wrapped too: the (portal) layout reads them for the sidebar's
// badges, and the page below it usually reads the same lists again in the
// same render.
export const getPortalProjects = cache(async (): Promise<PortalProject[]> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalProject[]>("/portal/projects", {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load projects");
  }
});

/**
 * getPortalProject
 *
 * The project's layout and each of its Overview/Board/Canvas pages all need
 * this, so it's wrapped in React's `cache()` — one request's worth of calls
 * with the same `projectId` share a single fetch, the same dedup
 * `getAgencyProject` uses on the staff side (lib/projects.ts).
 */
export const getPortalProject = cache(
  async (projectId: string): Promise<PortalProjectDetail> => {
    const headers = await authHeader();
    try {
      const { data } = await api.get<PortalProjectDetail>(
        `/portal/projects/${projectId}`,
        { headers },
      );
      return data;
    } catch (error) {
      rethrow(error, "Unable to load this project");
    }
  },
);

export async function getPortalTaskBoard(
  projectId: string,
): Promise<PortalTaskList[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalTaskList[]>(
      `/portal/projects/${projectId}/board`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load the board");
  }
}

export const getPortalInvoices = cache(async (): Promise<PortalInvoice[]> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalInvoice[]>("/portal/invoices", {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load invoices");
  }
});

// cache(): the page and its generateMetadata (the tab title) both read it.
export const getPortalInvoice = cache(async (
  invoiceId: string,
): Promise<PortalInvoiceDetail> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalInvoiceDetail>(
      `/portal/invoices/${invoiceId}`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load this invoice");
  }
});

/**
 * startPortalInvoiceCheckout
 *
 * Starts a real Stripe Checkout Session for the full outstanding balance via
 * `POST /portal/invoices/{invoiceId}/pay`, on the agency's own connected
 * Stripe account. Returns the URL to redirect the browser to. Rejects (409)
 * if the agency hasn't finished Stripe Connect onboarding yet.
 */
export async function startPortalInvoiceCheckout(
  invoiceId: string,
): Promise<string> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<{ checkout_url: string }>(
      `/portal/invoices/${invoiceId}/pay`,
      undefined,
      {
        headers,
      },
    );
    return data.checkout_url;
  } catch (error) {
    rethrow(error, "Unable to start checkout");
  }
}

/**
 * confirmPortalInvoicePayment
 *
 * Asks binx-api to check a just-finished Stripe Checkout Session directly
 * with Stripe (`POST /portal/invoices/{invoiceId}/pay/confirm`) and record
 * the payment if it has settled — idempotent, and safe alongside the
 * webhook. `sessionId` comes from the success_url's `session_id` param.
 */
export async function confirmPortalInvoicePayment(
  invoiceId: string,
  sessionId: string,
): Promise<PortalCheckoutConfirmation> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalCheckoutConfirmation>(
      `/portal/invoices/${invoiceId}/pay/confirm`,
      { session_id: sessionId },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "We couldn't confirm your payment with Stripe");
  }
}

/**
 * getPortalMeetingSettings
 *
 * The agency's timezone, slot length, and whether self-service booking is
 * currently on, via `GET /portal/meeting-settings` — trimmed to what the
 * booking flow needs (no admin-only fields).
 */
export const getPortalProposals = cache(async (): Promise<PortalProposal[]> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalProposal[]>("/portal/proposals", {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load proposals");
  }
});

// cache(): the page and its generateMetadata (the tab title) both read it.
export const getPortalProposal = cache(async (
  proposalId: string,
): Promise<PortalProposalDetail> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalProposalDetail>(
      `/portal/proposals/${proposalId}`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load this proposal");
  }
});

/**
 * signPortalProposal
 *
 * Signs with the signed-in contact's own name/email via
 * `POST /portal/proposals/{proposalId}/sign` — unlike the public share-link
 * flow, the portal already knows who this is, so there's nothing to type.
 */
export async function signPortalProposal(
  proposalId: string,
  consent: boolean,
  documentHash: string | null,
): Promise<PortalProposalDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalProposalDetail>(
      `/portal/proposals/${proposalId}/sign`,
      { consent, document_hash: documentHash },
      {
        headers,
      },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to sign this proposal");
  }
}

/** `PUT /portal/proposals/{proposalId}/options`: the contact's package and add-ons. */
export async function choosePortalProposalOptions(
  proposalId: string,
  packageId: string | null,
  addOnIds: string[],
): Promise<PortalProposalDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.put<PortalProposalDetail>(
      `/portal/proposals/${proposalId}/options`,
      { package_id: packageId, add_on_ids: addOnIds },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to save your choice");
  }
}

export async function declinePortalProposal(
  proposalId: string,
  reason: string | null,
): Promise<PortalProposalDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalProposalDetail>(
      `/portal/proposals/${proposalId}/decline`,
      { reason },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to decline this proposal");
  }
}

export const getPortalMeetingSettings = cache(
  async (): Promise<PortalMeetingSettings> => {
    const headers = await authHeader();
    try {
      const { data } = await api.get<PortalMeetingSettings>(
        "/portal/meeting-settings",
        { headers },
      );
      return data;
    } catch (error) {
      rethrow(error, "Unable to load meeting availability");
    }
  },
);

/**
 * getPortalAvailableSlots
 *
 * Open booking slots via `GET /portal/meetings/slots` — the exact same
 * computation the staff-side preview uses, scoped to this client's agency.
 * Empty when the agency has turned self-service booking off.
 */
export async function getPortalAvailableSlots(
  fromDate: string,
  toDate?: string,
): Promise<PortalSlot[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalSlot[]>("/portal/meetings/slots", {
      headers,
      params: { from_date: fromDate, to_date: toDate },
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load available times");
  }
}

export const getPortalMeetings = cache(async (): Promise<PortalMeeting[]> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalMeeting[]>("/portal/meetings", {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load meetings");
  }
});

/**
 * bookPortalMeeting
 *
 * Books an open slot via `POST /portal/meetings` — instant, no staff
 * approval step. Rejects (409) if the slot was taken by someone else
 * between the client fetching slots and submitting this, or (403) if
 * self-service booking has since been turned off.
 */
export async function bookPortalMeeting(
  input: PortalMeetingBookingInput,
): Promise<PortalMeeting> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalMeeting>("/portal/meetings", input, {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to book that time");
  }
}

/**
 * cancelPortalMeeting
 *
 * Cancels one of this client's own meetings via
 * `POST /portal/meetings/{meetingId}/cancel`.
 */
export async function cancelPortalMeeting(
  meetingId: string,
): Promise<PortalMeeting> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalMeeting>(
      `/portal/meetings/${meetingId}/cancel`,
      undefined,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to cancel this meeting");
  }
}

export const getPortalConversations = cache(
  async (): Promise<Conversation[]> => {
    const headers = await authHeader();
    try {
      const { data } = await api.get<Conversation[]>("/portal/conversations", {
        headers,
      });
      return data;
    } catch (error) {
      rethrow(error, "Unable to load messages");
    }
  },
);

export async function getPortalConversation(
  conversationId: string,
): Promise<ConversationDetail> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<ConversationDetail>(
      `/portal/conversations/${conversationId}`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load this conversation");
  }
}

export async function getPortalMessages(
  conversationId: string,
  options: { limit?: number; before?: string } = {},
): Promise<Message[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<Message[]>(
      `/portal/conversations/${conversationId}/messages`,
      {
        headers,
        params: { limit: options.limit ?? 50, before: options.before },
      },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load messages");
  }
}

export async function sendPortalMessage(
  conversationId: string,
  body: string,
): Promise<Message> {
  const headers = await authHeader();
  const form = new FormData();
  form.append("body", body);
  try {
    const { data } = await api.post<Message>(
      `/portal/conversations/${conversationId}/messages`,
      form,
      {
        headers: { ...headers, "Content-Type": undefined },
      },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to send your message");
  }
}

export async function markPortalConversationRead(
  conversationId: string,
): Promise<void> {
  const headers = await authHeader();
  try {
    await api.post(`/portal/conversations/${conversationId}/read`, undefined, {
      headers,
    });
  } catch (error) {
    rethrow(error, "Unable to update read state");
  }
}

// ---- Collaboration canvas ----
// The same board the agency team edits — full collaboration. Mirrors
// lib/boards.ts against the portal-scoped endpoints.

function canvasBase(projectId: string): string {
  return `/portal/projects/${projectId}/canvas`;
}

export async function getPortalBoard(
  projectId: string,
  boardId?: string,
): Promise<Board> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<Board>(canvasBase(projectId), {
      headers,
      params: boardId ? { board_id: boardId } : undefined,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load the canvas");
  }
}

export async function createPortalBoardItem(
  projectId: string,
  input: CreateBoardItemInput,
): Promise<BoardItem> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<BoardItem>(
      `${canvasBase(projectId)}/items`,
      input,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to add the card");
  }
}

export async function updatePortalBoardItem(
  projectId: string,
  itemId: string,
  patch: BoardItemPatch,
): Promise<BoardItem> {
  const headers = await authHeader();
  try {
    const { data } = await api.patch<BoardItem>(
      `${canvasBase(projectId)}/items/${itemId}`,
      patch,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to update the card");
  }
}

export async function deletePortalBoardItem(
  projectId: string,
  itemId: string,
): Promise<void> {
  const headers = await authHeader();
  try {
    await api.delete(`${canvasBase(projectId)}/items/${itemId}`, { headers });
  } catch (error) {
    rethrow(error, "Unable to delete the card");
  }
}

export async function uploadPortalBoardFile(
  projectId: string,
  file: File,
  placement: UploadPlacement,
): Promise<BoardItem> {
  const headers = await authHeader();
  const form = new FormData();
  form.append("file", file);
  try {
    const { data } = await api.post<BoardItem>(
      `${canvasBase(projectId)}/files`,
      form,
      {
        headers: { ...headers, "Content-Type": undefined },
        params: {
          x: placement.x,
          y: placement.y,
          board_id: placement.board_id,
          parent_id: placement.parent_id,
        },
      },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to upload the file");
  }
}

export async function uploadPortalBoardImage(
  projectId: string,
  file: File,
  placement: UploadPlacement,
): Promise<BoardItem> {
  const headers = await authHeader();
  const form = new FormData();
  form.append("file", file);
  try {
    const { data } = await api.post<BoardItem>(
      `${canvasBase(projectId)}/images`,
      form,
      {
        headers: { ...headers, "Content-Type": undefined },
        params: placement,
      },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to upload the image");
  }
}

export async function togglePortalBoardReaction(
  projectId: string,
  itemId: string,
  kind: string,
): Promise<BoardReactions> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<BoardReactions>(
      `${canvasBase(projectId)}/items/${itemId}/reactions`,
      { kind },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to react");
  }
}

export async function getPortalBoardComments(
  projectId: string,
  itemId: string,
): Promise<BoardComment[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<BoardComment[]>(
      `${canvasBase(projectId)}/items/${itemId}/comments`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load comments");
  }
}

export async function addPortalBoardComment(
  projectId: string,
  itemId: string,
  body: string,
): Promise<BoardComment> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<BoardComment>(
      `${canvasBase(projectId)}/items/${itemId}/comments`,
      { body },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to add the comment");
  }
}

export async function deletePortalBoardComment(
  projectId: string,
  itemId: string,
  commentId: string,
): Promise<void> {
  const headers = await authHeader();
  try {
    await api.delete(
      `${canvasBase(projectId)}/items/${itemId}/comments/${commentId}`,
      { headers },
    );
  } catch (error) {
    rethrow(error, "Unable to delete the comment");
  }
}

export async function decidePortalBoardApproval(
  projectId: string,
  itemId: string,
  decision: "approved" | "changes_requested",
  note?: string,
): Promise<BoardItem> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<BoardItem>(
      `${canvasBase(projectId)}/items/${itemId}/approval/decide`,
      { status: decision, note: note || null },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to record your decision");
  }
}

export async function getPortalBoardItemVersions(
  projectId: string,
  itemId: string,
): Promise<BoardItemVersion[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<BoardItemVersion[]>(
      `${canvasBase(projectId)}/items/${itemId}/versions`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load the version history");
  }
}

// ---- Kickoff ----
// Only visible once staff sends it (404 while it's still a draft — see
// binx-api's client_portal/router.py::_portal_kickoff_or_404). Submitting is
// one-shot: the endpoint flips the kickoff to "completed" and refuses a
// second POST.

export interface PortalKickoffAnswerInput {
  questionId: string;
  textValue?: string | null;
  selectedOptions?: string[];
  fileId?: string | null;
}

/**
 * getPortalPendingKickoffs
 *
 * Every sent kickoff still waiting on this client's answers, across all
 * their projects, via `GET /portal/kickoffs/pending` — what the (portal)
 * layout's invitation modal and the home page's attention list read.
 * `cache()`-wrapped since both of those run in the same render.
 */
export const getPortalPendingKickoffs = cache(
  async (): Promise<PortalPendingKickoff[]> => {
    const headers = await authHeader();
    try {
      const { data } = await api.get<PortalPendingKickoff[]>(
        "/portal/kickoffs/pending",
        { headers },
      );
      return data;
    } catch (error) {
      rethrow(error, "Unable to load your kickoffs");
    }
  },
);

export type PortalFile = Schemas["ClientFileRead"];

/** What this client has added to a project, newest first, and how large a
 * file can be. */
export async function getPortalFiles(
  projectId: string,
): Promise<Schemas["ClientFilesRead"]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<Schemas["ClientFilesRead"]>(
      `/portal/projects/${projectId}/files`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load your files");
  }
}

export async function deletePortalFile(
  projectId: string,
  fileId: string,
): Promise<void> {
  const headers = await authHeader();
  try {
    await api.delete(`/portal/projects/${projectId}/files/${fileId}`, {
      headers,
    });
  } catch (error) {
    rethrow(error, "Unable to remove the file");
  }
}

/**
 * getPortalAccess
 *
 * The accounts the agency asked this client to share, via
 * `GET /portal/access`. `cache()`-wrapped: the layout (sidebar), the home
 * page and the access page all read it.
 */
export const getPortalAccess = cache(async (): Promise<PortalAccessItem[]> => {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalAccessItem[]>("/portal/access", {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load your accounts");
  }
});

export async function updatePortalAccess(
  itemId: string,
  change: "shared" | "removed",
): Promise<void> {
  const headers = await authHeader();
  try {
    await api.post(`/portal/access/${itemId}/${change}`, undefined, {
      headers,
    });
  } catch (error) {
    rethrow(error, "Unable to update this account");
  }
}

export async function getPortalKickoff(
  projectId: string,
): Promise<PortalKickoff> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalKickoff>(
      `/portal/projects/${projectId}/kickoff`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to load this kickoff");
  }
}

export async function uploadPortalKickoffFile(
  projectId: string,
  file: File,
): Promise<{ file_id: string; file_name: string }> {
  const headers = await authHeader();
  const form = new FormData();
  form.append("file", file);
  try {
    const { data } = await api.post<{ file_id: string; file_name: string }>(
      `/portal/projects/${projectId}/kickoff/files`,
      form,
      { headers: { ...headers, "Content-Type": undefined } },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to upload that file");
  }
}

export async function submitPortalKickoffAnswers(
  projectId: string,
  answers: PortalKickoffAnswerInput[],
): Promise<PortalKickoff> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalKickoff>(
      `/portal/projects/${projectId}/kickoff/answers`,
      {
        answers: answers.map((a) => ({
          question_id: a.questionId,
          text_value: a.textValue ?? null,
          selected_options: a.selectedOptions ?? [],
          file_id: a.fileId ?? null,
        })),
      },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to submit your answers");
  }
}

// ---- Invitation (onboarding) ----

export interface PortalInvitationResendInput {
  email: string;
  agencyName: string;
  /** Set when the agency was picked from the name suggestions. */
  agencyId?: string;
}

/**
 * resendPortalInvitation
 *
 * Asks binx-api (`POST /portal/invitations/resend`, unauthenticated) to email
 * the invitation again if the named agency has an active one — pending, not
 * revoked, not expired — for this address. Resolves with binx-api's message,
 * which is the same whether or not anything matched.
 */
export async function resendPortalInvitation(
  input: PortalInvitationResendInput,
): Promise<string> {
  try {
    const { data } = await api.post<Schemas["ClientInvitationResendResponse"]>(
      "/portal/invitations/resend",
      {
        email: input.email,
        agency_name: input.agencyName,
        agency_id: input.agencyId ?? null,
      },
    );
    return data.message;
  } catch (error) {
    rethrow(error, "Unable to resend your invitation");
  }
}

/**
 * searchPortalAgencies
 *
 * Agencies whose name matches `query`, via the unauthenticated
 * `GET /portal/agencies/search` — the suggestions behind the agency field on
 * the portal's resend-invitation page. binx-api returns nothing for fewer
 * than two characters, and only ever a handful of id + name pairs.
 */
export async function searchPortalAgencies(
  query: string,
): Promise<PortalAgencyMatch[]> {
  try {
    const { data } = await api.get<PortalAgencyMatch[]>(
      "/portal/agencies/search",
      { params: { q: query } },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to search agencies");
  }
}

export async function previewPortalInvitation(
  token: string,
): Promise<PortalInvitationPreview> {
  try {
    const { data } = await api.get<PortalInvitationPreview>(
      "/portal/invitations/preview",
      {
        params: { token },
      },
    );
    return data;
  } catch (error) {
    rethrow(error, "This invitation link is invalid or has expired");
  }
}

export async function acceptPortalInvitation(
  token: string,
): Promise<PortalContext> {
  const headers = await authHeader();
  try {
    const { data } = await api.post<PortalContext>(
      "/portal/invitations/accept",
      { token },
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "Unable to accept this invitation");
  }
}

/**
 * resolveHome
 *
 * Where a signed-in user belongs: staff (an agency member) → `/dashboard`;
 * a client contact → `/portal`; an owner whose only agency is on its
 * deletion hold → `/deleted-agencies`; a former client contact →
 * `/portal-access-ended`; anyone else → onboarding. Used by the login
 * redirect and the two layout guards so the split lives in one place.
 */
export async function resolveHome(): Promise<
  | "/dashboard"
  | "/portal"
  | "/deleted-agencies"
  | "/portal-access-ended"
  | "/onboarding/two"
> {
  const agencies = await getMyAgencies().catch(() => []);
  if (agencies.length > 0) return "/dashboard";
  const portal = await getPortalContext();
  if (portal) return "/portal";
  const onHold = await getPendingDeletionAgencies().catch(() => []);
  if (onHold?.length > 0) return "/deleted-agencies";
  if (await hasPortalAccessEnded()) return "/portal-access-ended";
  return "/onboarding/two";
}

// ---- My Team ----

/**
 * getPortalTeam
 *
 * The agency people assigned to this client's projects, via
 * `GET /portal/team` — one entry per person with the projects (and project
 * roles) they hold. `email`/`phone` are null when the member has chosen not
 * to share them.
 */
export async function getPortalTeam(): Promise<PortalTeamMember[]> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<PortalTeamMember[]>("/portal/team", {
      headers,
    });
    return data;
  } catch (error) {
    rethrow(error, "Unable to load your team");
  }
}

/** The signing certificate for one of the contact's signed proposals. */
export async function getPortalProposalCertificate(
  proposalId: string,
): Promise<ProposalCertificate> {
  const headers = await authHeader();
  try {
    const { data } = await api.get<ProposalCertificate>(
      `/portal/proposals/${proposalId}/certificate`,
      { headers },
    );
    return data;
  } catch (error) {
    rethrow(error, "This signing certificate isn't available");
  }
}
