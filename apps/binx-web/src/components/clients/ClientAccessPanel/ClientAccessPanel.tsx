/**
 * ClientAccessPanel.tsx
 *
 * A client's accounts, from the agency's side: what they still have to
 * share, what to check, what works, and what has been handed back. Each row
 * offers only what makes sense next. When the client has no open projects
 * left, it suggests asking for everything to be removed.
 *
 * @module apps/binx-web/src/components/clients/ClientAccessPanel/ClientAccessPanel.tsx
 * @author Binx Portal
 */
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  confirmAccessAction,
  deleteAccessAction,
  markRemovedAction,
  remindAccessAction,
  requestRemovalAction,
  sendBackAccessAction,
  updateAccessAction,
  type AccessActionResult,
} from "@/app/(app)/clients/[clientId]/access/actions";
import {
  ACCESS_STATUS_LABELS,
  accessDay,
  accessLabel,
  isShared,
  needsClient,
  type AccessItem,
} from "@/lib/client-access-client";
import LocalTime from "@/components/portal/LocalTime/LocalTime";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog/ConfirmDialog";

import styles from "./ClientAccessPanel.module.scss";

interface ClientAccessPanelProps {
  agencyId: string;
  clientId: string;
  clientName: string;
  items: AccessItem[];
  /** They have had projects, and every one is finished. */
  workHasEnded: boolean;
}

const Day = ({ at }: { at: string }) => <LocalTime iso={at} format={accessDay} />;

const History = ({ item }: { item: AccessItem }) => {
  if (item.status === "removed" && item.removed_at)
    return <>Removed <Day at={item.removed_at} /></>;
  if (item.confirmed_at)
    return (
      <>
        Confirmed <Day at={item.confirmed_at} />
        {item.confirmed_by_name && ` by ${item.confirmed_by_name}`}
      </>
    );
  if (item.shared_at)
    return (
      <>
        Shared <Day at={item.shared_at} />
        {item.shared_by_name && ` by ${item.shared_by_name}`}
      </>
    );
  return <>Requested <Day at={item.created_at} /></>;
};

const ClientAccessPanel = ({
  agencyId,
  clientId,
  clientName,
  items,
  workHasEnded,
}: ClientAccessPanelProps) => {
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState<{
    id: string;
    kind: "edit" | "send-back";
  } | null>(null);
  const { confirm, dialog } = useConfirmDialog();

  const run = (
    action: () => Promise<AccessActionResult>,
    success: string,
    onDone?: () => void,
  ) =>
    startTransition(async () => {
      const result = await action();
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(success);
      onDone?.();
    });

  const waiting = items.filter(needsClient);
  const shared = items.filter(isShared);
  const lastReminder = waiting
    .map((item) => item.last_reminded_at)
    .filter((at): at is string => at !== null)
    .sort()
    .at(-1);

  const askToRemove = async (targets: AccessItem[]) => {
    const what =
      targets.length === 1
        ? accessLabel(targets[0])
        : `all ${targets.length} accounts`;
    const agreed = await confirm({
      title: `Ask ${clientName} to remove your access?`,
      description: `They'll be emailed the steps for ${what}. Your access keeps working until they do it.`,
      confirmLabel: "Ask them",
    });
    if (!agreed) return;
    run(
      () =>
        requestRemovalAction(
          agencyId,
          clientId,
          targets.map((item) => item.id),
        ),
      `Asked ${clientName} to remove your access`,
    );
  };

  const markRemoved = async (item: AccessItem) => {
    const agreed = await confirm({
      title: `Is your access to ${accessLabel(item)} really gone?`,
      description:
        "This only updates the record. It doesn't remove anything on the platform itself.",
      confirmLabel: "Yes, it's removed",
    });
    if (!agreed) return;
    run(
      () => markRemovedAction(agencyId, clientId, item.id),
      "Marked as removed",
    );
  };

  const remove = async (item: AccessItem) => {
    const agreed = await confirm({
      title: `Delete ${accessLabel(item)} from the list?`,
      description:
        item.status === "requested"
          ? `${clientName} won't be asked for it any more.`
          : "The record that it was shared and removed goes too.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!agreed) return;
    run(() => deleteAccessAction(agencyId, clientId, item.id), "Deleted");
  };

  if (items.length === 0) {
    return (
      <p className={styles.empty}>
        Nothing requested yet. Request access to the ads, social profiles or
        website you&apos;ll work on, and {clientName} will see how to add you.
      </p>
    );
  }

  const button = (label: string, onClick: () => void, item: AccessItem) => (
    <button
      type="button"
      className={styles.action}
      onClick={onClick}
      disabled={isPending}
      aria-label={`${label}: ${accessLabel(item)}`}
    >
      {label}
    </button>
  );

  const actionsFor = (item: AccessItem) => {
    const works = (label: string) =>
      button(
        label,
        () =>
          run(
            () => confirmAccessAction(agencyId, clientId, item.id),
            "Marked as working",
          ),
        item,
      );
    const broken = (label: string) =>
      button(label, () => setForm({ id: item.id, kind: "send-back" }), item);
    switch (item.status) {
      case "requested":
        return (
          <>
            {button(
              "Edit",
              () => setForm({ id: item.id, kind: "edit" }),
              item,
            )}
            {works("Already works")}
            {button("Delete", () => void remove(item), item)}
          </>
        );
      case "shared":
        return (
          <>
            {works("It works")}
            {broken("Doesn't work")}
          </>
        );
      case "confirmed":
        return (
          <>
            {broken("Stopped working")}
            {button("Ask to remove", () => void askToRemove([item]), item)}
            {button("Mark as removed", () => void markRemoved(item), item)}
          </>
        );
      case "removing":
        return button("Mark as removed", () => void markRemoved(item), item);
      case "removed":
        return button("Delete", () => void remove(item), item);
    }
  };

  return (
    <div className={styles.panel}>
      {dialog}
      {workHasEnded && shared.length > 0 && (
        <div className={styles.notice} role="status">
          <p>
            <strong>{clientName} has no open projects.</strong> If the work is
            finished, ask them to remove your access to{" "}
            {shared.length === 1
              ? accessLabel(shared[0])
              : `these ${shared.length} accounts`}
            .
          </p>
          <button
            type="button"
            className={styles.action}
            onClick={() => void askToRemove(shared)}
            disabled={isPending}
          >
            Ask to remove {shared.length === 1 ? "it" : "all"}
          </button>
        </div>
      )}
      {waiting.length > 0 && (
        <div className={styles.waiting}>
          <p>
            {waiting.length} waiting on {clientName}
            {lastReminder && (
              <>
                {" · Last reminded "}
                <Day at={lastReminder} />
              </>
            )}
          </p>
          <button
            type="button"
            className={styles.action}
            disabled={isPending}
            onClick={() =>
              run(
                () => remindAccessAction(agencyId, clientId),
                `Reminder sent to ${clientName}`,
              )
            }
          >
            Send a reminder
          </button>
        </div>
      )}

      <ul className={styles.list}>
        {items.map((item) => (
          <li key={item.id} className={styles.item} data-status={item.status}>
            <div className={styles.row}>
              <div className={styles.text}>
                <div className={styles.nameRow}>
                  <h3 className={styles.name}>{accessLabel(item)}</h3>
                  <span className={styles.status} data-status={item.status}>
                    {ACCESS_STATUS_LABELS[item.status]}
                  </span>
                </div>
                <p className={styles.meta}>
                  {item.grant_label}: {item.grant_to}
                </p>
                <p className={styles.meta}><History item={item} /></p>
                {item.note && <p className={styles.note}>{item.note}</p>}
                {item.sent_back_note && (
                  <p className={styles.note}>
                    You said: “{item.sent_back_note}”
                  </p>
                )}
              </div>
              {form?.id !== item.id && (
                <div className={styles.actions}>{actionsFor(item)}</div>
              )}
            </div>

            {form?.id === item.id && (
              <form
                className={styles.form}
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const value = (key: string) =>
                    String(data.get(key) ?? "").trim();
                  const close = () => setForm(null);
                  if (form.kind === "edit") {
                    run(
                      () =>
                        updateAccessAction(agencyId, clientId, item.id, {
                          grant_to: value("grant_to"),
                          account: value("account") || null,
                          note: value("note") || null,
                        }),
                      "Saved",
                      close,
                    );
                  } else {
                    run(
                      () =>
                        sendBackAccessAction(
                          agencyId,
                          clientId,
                          item.id,
                          value("reason"),
                        ),
                      `Sent back to ${clientName}`,
                      close,
                    );
                  }
                }}
              >
                {form.kind === "edit" ? (
                  <>
                    <label>
                      {item.grant_label}
                      <input
                        name="grant_to"
                        defaultValue={item.grant_to}
                        maxLength={255}
                        required
                      />
                    </label>
                    <label>
                      Which account? (optional)
                      <input
                        name="account"
                        defaultValue={item.account ?? ""}
                        maxLength={255}
                      />
                    </label>
                    <label>
                      Note for the client (optional)
                      <textarea
                        name="note"
                        defaultValue={item.note ?? ""}
                        maxLength={1000}
                        rows={2}
                      />
                    </label>
                  </>
                ) : (
                  <label>
                    What&apos;s wrong? {clientName} will see this.
                    <textarea
                      name="reason"
                      maxLength={1000}
                      rows={2}
                      required
                      autoFocus
                      placeholder="e.g. We can see the Page, but not the ad account."
                    />
                  </label>
                )}
                <div className={styles.formActions}>
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => setForm(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={styles.primary}
                    disabled={isPending}
                  >
                    {form.kind === "edit" ? "Save" : "Send back"}
                  </button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ClientAccessPanel;
