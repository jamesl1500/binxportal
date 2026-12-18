/**
 * actions.ts - Invoicing
 *
 * Server actions for the invoicing pages — plain authenticated mutations (no
 * session cookies change), calling binx-api directly via `lib/invoicing.ts`.
 * Every action returns `{ error?, ... }`, the same shape the project actions use.
 *
 * @module apps/binx-web/src/app/(app)/invoices/actions.ts
 * @author Binx Portal
 */
"use server";

import { queueAnalyticsEvent } from "@/lib/analytics-server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { generateInvoiceReminder } from "@/lib/ai";
import { AuthApiError } from "@/lib/auth";
import {
  addInvoicePayment,
  type BillingSettings,
  type BillingSettingsInput,
  createInvoice,
  deleteInvoice,
  deleteInvoicePayment,
  type InvoiceDetail,
  type InvoiceInput,
  issueInvoice,
  type PaymentInput,
  startStripeConnectOnboarding,
  updateBillingSettings,
  updateInvoice,
  voidInvoice,
} from "@/lib/invoicing";
import type { StripeConnectReturnTo } from "@/lib/invoicing";

function errorResult(error: unknown, fallback: string): { error: string } {
  if (error instanceof AuthApiError) {
    return { error: error.message };
  }
  return { error: fallback };
}

export interface BillingSettingsActionResult {
  error?: string;
  /** binx-api's per-field messages on a 422, keyed by its field names. */
  fieldErrors?: Record<string, string>;
  settings?: BillingSettings;
}

export async function updateBillingSettingsAction(
  agencyId: string,
  input: BillingSettingsInput,
): Promise<BillingSettingsActionResult> {
  try {
    const settings = await updateBillingSettings(agencyId, input);
    refresh();
    return { settings };
  } catch (error) {
    if (error instanceof AuthApiError && error.fieldErrors) {
      return {
        error: "Some settings need fixing. See the highlighted fields.",
        fieldErrors: error.fieldErrors,
      };
    }
    return errorResult(error, "Unable to update billing settings");
  }
}

export interface RedirectActionResult {
  error?: string;
  redirectUrl?: string;
}

export async function startStripeConnectOnboardingAction(
  agencyId: string,
  returnTo: StripeConnectReturnTo = "settings",
): Promise<RedirectActionResult> {
  try {
    await queueAnalyticsEvent("stripe_connect_start");
    return {
      redirectUrl: await startStripeConnectOnboarding(agencyId, returnTo),
    };
  } catch (error) {
    return errorResult(error, "Unable to start Stripe onboarding");
  }
}

export interface InvoiceActionResult {
  error?: string;
  invoice?: InvoiceDetail;
}

export async function createInvoiceAction(
  agencyId: string,
  input: InvoiceInput,
): Promise<InvoiceActionResult> {
  try {
    const invoice = await createInvoice(agencyId, input);
    await queueAnalyticsEvent("invoice_created");
    return { invoice };
  } catch (error) {
    return errorResult(error, "Unable to create invoice");
  }
}

export async function updateInvoiceAction(
  agencyId: string,
  invoiceId: string,
  input: InvoiceInput,
): Promise<InvoiceActionResult> {
  try {
    return { invoice: await updateInvoice(agencyId, invoiceId, input) };
  } catch (error) {
    return errorResult(error, "Unable to update invoice");
  }
}

export async function issueInvoiceAction(
  agencyId: string,
  invoiceId: string,
  sendNotice: boolean,
  recipientEmail?: string | null,
): Promise<InvoiceActionResult> {
  try {
    const invoice = await issueInvoice(
      agencyId,
      invoiceId,
      sendNotice,
      recipientEmail,
    );
    refresh();
    return { invoice };
  } catch (error) {
    return errorResult(error, "Unable to issue invoice");
  }
}

export async function voidInvoiceAction(
  agencyId: string,
  invoiceId: string,
): Promise<InvoiceActionResult> {
  try {
    const invoice = await voidInvoice(agencyId, invoiceId);
    refresh();
    return { invoice };
  } catch (error) {
    refresh(); // a refusal can mean an online payment came in meanwhile
    return errorResult(error, "Unable to void invoice");
  }
}

export async function deleteInvoiceAction(
  agencyId: string,
  invoiceId: string,
): Promise<{ error?: string }> {
  try {
    await deleteInvoice(agencyId, invoiceId);
  } catch (error) {
    return errorResult(error, "Unable to delete invoice");
  }
  redirect("/invoices");
}

export async function addInvoicePaymentAction(
  agencyId: string,
  invoiceId: string,
  input: PaymentInput,
): Promise<InvoiceActionResult> {
  try {
    const invoice = await addInvoicePayment(agencyId, invoiceId, input);
    refresh();
    return { invoice };
  } catch (error) {
    refresh(); // a refusal can mean an online payment came in meanwhile
    return errorResult(error, "Unable to record payment");
  }
}

export async function deleteInvoicePaymentAction(
  agencyId: string,
  invoiceId: string,
  paymentId: string,
): Promise<InvoiceActionResult> {
  try {
    return {
      invoice: await deleteInvoicePayment(agencyId, invoiceId, paymentId),
    };
  } catch (error) {
    return errorResult(error, "Unable to remove payment");
  }
}

// ---- AI ----

export interface AiInvoiceReminderActionResult {
  error?: string;
  draft?: string;
}

export async function generateInvoiceReminderAction(
  agencyId: string,
  invoiceId: string,
): Promise<AiInvoiceReminderActionResult> {
  try {
    return { draft: await generateInvoiceReminder(agencyId, invoiceId) };
  } catch (error) {
    return errorResult(error, "Unable to draft a reminder");
  }
}
