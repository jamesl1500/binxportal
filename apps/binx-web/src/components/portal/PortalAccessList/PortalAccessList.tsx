/**
 * PortalAccessList.tsx
 *
 * The client's side of account access. What needs doing comes first, one
 * card per account with the platform's own steps and the agency's detail
 * ready to copy; then what is shared now, with how to take it back; then
 * what has been removed.
 *
 * @module apps/binx-web/src/components/portal/PortalAccessList/PortalAccessList.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";

import { updatePortalAccessAction } from "@/app/(portal)/portal/access/actions";
import {
  accessDay,
  accessLabel,
  isShared,
  needsClient,
  type PortalAccessItem,
} from "@/lib/client-access-client";
import LocalTime from "@/components/portal/LocalTime/LocalTime";
import { usePreviewLock } from "@/components/portal/PortalPreview/PortalPreviewProvider";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog/ConfirmDialog";

import styles from "./PortalAccessList.module.scss";

interface PortalAccessListProps {
  items: PortalAccessItem[];
  agencyName: string;
}

const CopyDetail = ({ label, value }: { label: string; value: string }) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error("Couldn't copy. Select the text instead.");
    }
  };

  return (
    <div className={styles.detail}>
      <span className={styles.detailText}>
        <span className={styles.detailLabel}>{label}</span>
        <span className={styles.detailValue}>{value}</span>
      </span>
      <button
        type="button"
        className={styles.secondary}
        onClick={() => void copy()}
        aria-label={`Copy ${label.toLowerCase()}: ${value}`}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
};

const Steps = ({
  item,
  steps,
}: {
  item: PortalAccessItem;
  steps: string[];
}) => (
  <>
    <ol className={styles.steps}>
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
    {item.help_url && (
      <a
        className={styles.help}
        href={item.help_url}
        target="_blank"
        rel="noopener noreferrer"
      >
        Menus look different? See {item.name}&apos;s own help
        <ExternalLink aria-hidden="true" />
      </a>
    )}
  </>
);

const PortalAccessList = ({ items, agencyName }: PortalAccessListProps) => {
  const [isPending, startTransition] = useTransition();
  const { lockProps } = usePreviewLock();
  const { confirm, dialog } = useConfirmDialog();

  const update = (item: PortalAccessItem, change: "shared" | "removed") =>
    startTransition(async () => {
      const result = await updatePortalAccessAction(item.id, change);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(
        change === "shared"
          ? `Thanks! ${agencyName} will check that it works.`
          : `${accessLabel(item)} is marked as removed.`,
      );
    });

  const removeEarly = async (item: PortalAccessItem) => {
    const agreed = await confirm({
      title: `Have you removed ${agencyName} from ${accessLabel(item)}?`,
      description: `${agencyName} will be told. This only updates the record, so follow the steps first.`,
      confirmLabel: "Yes, I've removed them",
    });
    if (agreed) update(item, "removed");
  };

  const todo = items.filter(needsClient);
  const shared = items.filter(isShared);
  const removed = items.filter((item) => item.status === "removed");

  return (
    <div className={styles.sections}>
      {dialog}
      {todo.length > 0 && (
        <section aria-labelledby="access-todo" className={styles.section}>
          <h2 id="access-todo" className={styles.sectionTitle}>
            To do
          </h2>
          {todo.map((item) => {
            const removing = item.status === "removing";
            return (
              <article key={item.id} className={styles.card}>
                <h3 className={styles.name}>
                  {removing ? "Remove access to " : "Share "}
                  {accessLabel(item)}
                </h3>
                {item.sent_back_note && (
                  <p className={styles.sentBack}>
                    <strong>{agencyName} couldn&apos;t get in yet:</strong>{" "}
                    {item.sent_back_note}
                  </p>
                )}
                {!removing && item.note && (
                  <p className={styles.note}>{item.note}</p>
                )}
                <CopyDetail label={item.grant_label} value={item.grant_to} />
                <Steps
                  item={item}
                  steps={removing ? item.removal_steps : item.steps}
                />
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={isPending}
                    onClick={() => update(item, removing ? "removed" : "shared")}
                    aria-label={
                      removing
                        ? `I've removed access to ${accessLabel(item)}`
                        : `I've shared ${accessLabel(item)}`
                    }
                    {...lockProps}
                  >
                    {removing ? "I've removed access" : "I've done this"}
                  </button>
                  <Link href="/portal/messages" className={styles.stuck}>
                    Stuck? Message {agencyName}
                  </Link>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {shared.length > 0 && (
        <section aria-labelledby="access-shared" className={styles.section}>
          <h2 id="access-shared" className={styles.sectionTitle}>
            Shared with {agencyName}
          </h2>
          {shared.map((item) => (
            <article key={item.id} className={styles.card}>
              <div>
                <h3 className={styles.name}>{accessLabel(item)}</h3>
                <p className={styles.meta}>
                  {item.status === "confirmed"
                    ? `Working for ${item.grant_to}`
                    : `Shared with ${item.grant_to}. ${agencyName} will check that it works.`}
                </p>
              </div>
              <details className={styles.details}>
                <summary>How to remove access</summary>
                <Steps item={item} steps={item.removal_steps} />
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={isPending}
                  onClick={() => void removeEarly(item)}
                  aria-label={`I've removed access to ${accessLabel(item)}`}
                  {...lockProps}
                >
                  I&apos;ve removed access
                </button>
              </details>
            </article>
          ))}
        </section>
      )}

      {removed.length > 0 && (
        <section aria-labelledby="access-removed" className={styles.section}>
          <h2 id="access-removed" className={styles.sectionTitle}>
            Removed
          </h2>
          <ul className={styles.removed}>
            {removed.map((item) => (
              <li key={item.id}>
                {accessLabel(item)}
                {item.removed_at && (
                  <span className={styles.meta}>
                    {" "}
                    · <LocalTime iso={item.removed_at} format={accessDay} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export default PortalAccessList;
