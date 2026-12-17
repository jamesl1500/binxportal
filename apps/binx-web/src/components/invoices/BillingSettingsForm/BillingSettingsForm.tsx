/**
 * BillingSettingsForm.tsx
 *
 * The agency's invoicing configuration: the "from" block that every invoice
 * renders, the currency, the numbering scheme, and the defaults a new invoice
 * is seeded with. Owner/admin only — members see a read-only summary.
 *
 * Every rule is checked twice: here, with the message beside the field, and
 * again by binx-api (`BillingSettingsUpdate`), whose 422 is mapped back onto
 * the same fields. A save that fails for any other reason (the network, a
 * deploy in between) keeps everything typed and offers Retry — it never
 * throws to the error boundary, which would replace the form.
 *
 * @module apps/binx-web/src/components/invoices/BillingSettingsForm/BillingSettingsForm.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import type { BillingSettings, BillingSettingsInput } from "@/lib/invoicing";
import { updateBillingSettingsAction } from "@/app/(app)/invoices/actions";

import styles from "./BillingSettingsForm.module.scss";

const NUMBER = { error: "Enter a number" };

const wholeNumber = (label: string, min: number, max?: number) => {
  let rule = z
    .number(NUMBER)
    .int(`${label} must be a whole number`)
    .min(min, `${label} can't be less than ${min}`);
  if (max !== undefined) rule = rule.max(max, `${label} can't be more than ${max}`);
  return rule;
};

const schema = z.object({
  legalName: z.string().trim().max(255, "Keep it under 255 characters").optional().or(z.literal("")),
  address: z.string().trim().max(2048, "Keep it under 2,048 characters").optional().or(z.literal("")),
  taxId: z.string().trim().max(64, "Keep it under 64 characters").optional().or(z.literal("")),
  contactEmail: z
    .string()
    .trim()
    .email("Enter a valid email")
    .max(255)
    .optional()
    .or(z.literal("")),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "3-letter currency code"),
  invoicePrefix: z.string().max(16, "Use 16 characters or fewer"),
  nextInvoiceNumber: wholeNumber("Next number", 1),
  numberPadding: wholeNumber("Digits", 1, 9),
  defaultDueDays: wholeNumber("Payment terms", 0, 365),
  defaultTaxRatePercent: z
    .number(NUMBER)
    .min(0, "Tax rate can't be negative")
    .max(100, "Tax rate can't be more than 100%")
    .refine(
      (value) => Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6,
      "Use at most 3 decimal places",
    ),
  paymentInstructions: z.string().trim().max(2048, "Keep it under 2,048 characters").optional().or(z.literal("")),
  defaultNotes: z.string().trim().max(4096, "Keep it under 4,096 characters").optional().or(z.literal("")),
});

type Values = z.infer<typeof schema>;

/** binx-api's field names → this form's, for mapping a 422 back onto inputs. */
const API_FIELDS: Record<string, FieldPath<Values>> = {
  legal_name: "legalName",
  address: "address",
  tax_id: "taxId",
  contact_email: "contactEmail",
  currency: "currency",
  invoice_prefix: "invoicePrefix",
  next_invoice_number: "nextInvoiceNumber",
  number_padding: "numberPadding",
  default_due_days: "defaultDueDays",
  default_tax_rate_percent: "defaultTaxRatePercent",
  payment_instructions: "paymentInstructions",
  default_notes: "defaultNotes",
};

function toInput(values: Values): BillingSettingsInput {
  return {
    legalName: values.legalName?.trim() || null,
    address: values.address?.trim() || null,
    taxId: values.taxId?.trim() || null,
    contactEmail: values.contactEmail?.trim() || null,
    currency: values.currency.trim().toUpperCase(),
    invoicePrefix: values.invoicePrefix,
    nextInvoiceNumber: values.nextInvoiceNumber,
    numberPadding: values.numberPadding,
    defaultDueDays: values.defaultDueDays,
    defaultTaxRatePercent: String(values.defaultTaxRatePercent),
    paymentInstructions: values.paymentInstructions?.trim() || null,
    defaultNotes: values.defaultNotes?.trim() || null,
  };
}

interface BillingSettingsFormProps {
  agencyId: string;
  settings: BillingSettings;
  canManage: boolean;
}

type Status =
  | { kind: "idle" }
  | { kind: "saved" }
  | { kind: "invalid"; message: string }
  | { kind: "failed"; message: string };

const BillingSettingsForm = ({
  agencyId,
  settings,
  canManage,
}: BillingSettingsFormProps) => {
  const [isPending, startTransition] = useTransition();
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      legalName: settings.legal_name ?? "",
      address: settings.address ?? "",
      taxId: settings.tax_id ?? "",
      contactEmail: settings.contact_email ?? "",
      currency: settings.currency,
      invoicePrefix: settings.invoice_prefix,
      nextInvoiceNumber: settings.next_invoice_number,
      numberPadding: settings.number_padding,
      defaultDueDays: settings.default_due_days,
      defaultTaxRatePercent: Number.parseFloat(
        settings.default_tax_rate_percent,
      ),
      paymentInstructions: settings.payment_instructions ?? "",
      defaultNotes: settings.default_notes ?? "",
    },
  });

  if (!canManage) {
    return (
      <div className={styles.readonly}>
        <p className={styles.readonlyNote}>
          Only an owner or admin can change billing settings.
        </p>
        <dl className={styles.summary}>
          <div>
            <dt>Billing name</dt>
            <dd>{settings.legal_name || "—"}</dd>
          </div>
          <div>
            <dt>Currency</dt>
            <dd>{settings.currency}</dd>
          </div>
          <div>
            <dt>Next number</dt>
            <dd>
              {settings.invoice_prefix}
              {String(settings.next_invoice_number).padStart(
                settings.number_padding,
                "0",
              )}
            </dd>
          </div>
          <div>
            <dt>Default terms</dt>
            <dd>
              Net {settings.default_due_days} days ·{" "}
              {Number.parseFloat(settings.default_tax_rate_percent)}% tax
            </dd>
          </div>
        </dl>
      </div>
    );
  }

  const onSubmit = (values: Values) => {
    setStatus({ kind: "idle" });
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof updateBillingSettingsAction>>;
      try {
        result = await updateBillingSettingsAction(agencyId, toInput(values));
      } catch {
        // The request itself failed (offline, a timeout, the app redeployed
        // under this tab). Nothing was lost: the fields still hold what was
        // typed, and Retry sends it again.
        setStatus({
          kind: "failed",
          message:
            "We couldn't reach Binx to save your settings. Your changes are still here. Check your connection and try again.",
        });
        return;
      }

      if (result.fieldErrors) {
        let first: FieldPath<Values> | null = null;
        for (const [apiField, message] of Object.entries(result.fieldErrors)) {
          const field = API_FIELDS[apiField];
          if (!field) continue;
          setError(field, { type: "server", message });
          first ??= field;
        }
        if (first) setFocus(first);
        setStatus({
          kind: "invalid",
          message: result.error ?? "Some settings need fixing.",
        });
        return;
      }
      if (result.error) {
        setStatus({ kind: "failed", message: result.error });
        return;
      }
      setStatus({ kind: "saved" });
    });
  };

  const onInvalid = () => {
    setStatus({
      kind: "invalid",
      message: "Some settings need fixing. See the highlighted fields.",
    });
  };

  const submit = handleSubmit(onSubmit, onInvalid);

  /** Props tying an input to its error message, for screen readers too. */
  const describe = (field: FieldPath<Values>) => {
    const invalid = Boolean(errors[field]);
    return {
      "aria-invalid": invalid,
      "aria-describedby": invalid ? `${field}-error` : undefined,
    };
  };

  const fieldError = (field: FieldPath<Values>) =>
    errors[field] ? (
      <p id={`${field}-error`} className={styles.error}>
        {errors[field]?.message}
      </p>
    ) : null;

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>
          Invoice &ldquo;from&rdquo; block
        </legend>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="legalName">
            Billing name
          </label>
          <input
            id="legalName"
            className={styles.input}
            {...describe("legalName")}
            {...register("legalName")}
          />
          {fieldError("legalName")}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="address">
            Address
          </label>
          <textarea
            id="address"
            className={styles.textarea}
            rows={3}
            {...describe("address")}
            {...register("address")}
          />
          {fieldError("address")}
        </div>
        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="taxId">
              Tax ID
            </label>
            <input
              id="taxId"
              className={styles.input}
              {...describe("taxId")}
              {...register("taxId")}
            />
            {fieldError("taxId")}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="contactEmail">
              Billing email
            </label>
            <input
              id="contactEmail"
              type="email"
              className={styles.input}
              {...describe("contactEmail")}
              {...register("contactEmail")}
            />
            {fieldError("contactEmail")}
          </div>
        </div>
      </fieldset>

      <fieldset className={styles.group}>
        <legend className={styles.legend}>Numbering &amp; currency</legend>
        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="currency">
              Currency
            </label>
            <input
              id="currency"
              className={styles.input}
              maxLength={3}
              {...describe("currency")}
              {...register("currency")}
            />
            {fieldError("currency")}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="invoicePrefix">
              Number prefix
            </label>
            <input
              id="invoicePrefix"
              className={styles.input}
              {...describe("invoicePrefix")}
              {...register("invoicePrefix")}
            />
            {fieldError("invoicePrefix")}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="nextInvoiceNumber">
              Next number
            </label>
            <input
              id="nextInvoiceNumber"
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              className={styles.input}
              {...describe("nextInvoiceNumber")}
              {...register("nextInvoiceNumber", { valueAsNumber: true })}
            />
            {fieldError("nextInvoiceNumber")}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="numberPadding">
              Digits
            </label>
            <input
              id="numberPadding"
              type="number"
              min="1"
              max="9"
              step="1"
              inputMode="numeric"
              className={styles.input}
              {...describe("numberPadding")}
              {...register("numberPadding", { valueAsNumber: true })}
            />
            {fieldError("numberPadding")}
          </div>
        </div>
      </fieldset>

      <fieldset className={styles.group}>
        <legend className={styles.legend}>New-invoice defaults</legend>
        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="defaultDueDays">
              Payment terms (days)
            </label>
            <input
              id="defaultDueDays"
              type="number"
              min="0"
              max="365"
              step="1"
              inputMode="numeric"
              className={styles.input}
              {...describe("defaultDueDays")}
              {...register("defaultDueDays", { valueAsNumber: true })}
            />
            {fieldError("defaultDueDays")}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="defaultTaxRatePercent">
              Default tax rate (%)
            </label>
            <input
              id="defaultTaxRatePercent"
              type="number"
              min="0"
              max="100"
              step="0.001"
              inputMode="decimal"
              className={styles.input}
              {...describe("defaultTaxRatePercent")}
              {...register("defaultTaxRatePercent", { valueAsNumber: true })}
            />
            {fieldError("defaultTaxRatePercent")}
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="paymentInstructions">
            Payment instructions
          </label>
          <textarea
            id="paymentInstructions"
            className={styles.textarea}
            rows={2}
            {...describe("paymentInstructions")}
            {...register("paymentInstructions")}
          />
          {fieldError("paymentInstructions")}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="defaultNotes">
            Default notes
          </label>
          <textarea
            id="defaultNotes"
            className={styles.textarea}
            rows={2}
            {...describe("defaultNotes")}
            {...register("defaultNotes")}
          />
          {fieldError("defaultNotes")}
        </div>
      </fieldset>

      {(status.kind === "invalid" || status.kind === "failed") && (
        <div className={styles.formError} role="alert">
          <p>{status.message}</p>
          {status.kind === "failed" && (
            <button
              type="button"
              className={styles.retry}
              onClick={() => void submit()}
              disabled={isPending}
            >
              Retry
            </button>
          )}
        </div>
      )}
      {status.kind === "saved" && !isPending && (
        <p className={styles.formSuccess} role="status">
          Billing settings saved.
        </p>
      )}

      <button type="submit" className={styles.submit} disabled={isPending}>
        {isPending ? "Saving…" : "Save billing settings"}
      </button>
    </form>
  );
};

export default BillingSettingsForm;
