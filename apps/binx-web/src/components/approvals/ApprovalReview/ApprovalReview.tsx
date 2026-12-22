/**
 * ApprovalReview.tsx
 *
 * The cards on an approval link, each with Approve and Request changes, plus
 * "Approve all" when several are waiting. The visitor types their name once;
 * it's recorded with every answer. Each answer carries the version on screen,
 * so binx-api refuses it if the card changed in the meantime.
 *
 * @module apps/binx-web/src/components/approvals/ApprovalReview/ApprovalReview.tsx
 * @author Binx Portal
 */
"use client";

import { useRef, useState, useTransition } from "react";
import { Check, ExternalLink, FileText, MessageSquare } from "lucide-react";

import { decideApprovalAction } from "@/app/approvals/public/actions";
import type { PublicApproval, PublicApprovalCard } from "@/lib/approval-links";

import styles from "./ApprovalReview.module.scss";

const STATUS: Record<string, string> = {
  pending: "Waiting for you",
  approved: "Approved",
  changes_requested: "Changes requested",
};

const isHttp = (url: string) => /^https?:\/\//i.test(url);

const CardBody = ({ card, token }: { card: PublicApprovalCard; token: string }) => {
  const file = `/api/approvals/public/${encodeURIComponent(token)}/files/${card.id}?v=${card.version_number}`;
  if (card.type === "image") {
    return (
      <a href={file} target="_blank" rel="noopener" className={styles.image}>
        {/* eslint-disable-next-line @next/next/no-img-element -- proxied, token-scoped upload */}
        <img src={file} alt={card.file_name ?? "Work to review"} />
      </a>
    );
  }
  if (card.type === "file") {
    return (
      <a href={file} className={styles.attachment}>
        <FileText aria-hidden="true" /> {card.file_name ?? "Download the file"}
      </a>
    );
  }
  if (card.type === "link" && card.url && isHttp(card.url)) {
    return (
      <a href={card.url} target="_blank" rel="noopener noreferrer" className={styles.attachment}>
        <ExternalLink aria-hidden="true" /> {card.text || card.url}
      </a>
    );
  }
  return <p className={styles.note}>{card.text}</p>;
};

const ApprovalReview = ({ token, initial }: { token: string; initial: PublicApproval }) => {
  const [cards, setCards] = useState(initial.cards);
  const [name, setName] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);

  const waiting = cards.filter((card) => card.status === "pending");

  const answer = (targets: PublicApprovalCard[], status: "approved" | "changes_requested", withNote?: string) => {
    if (name.trim() === "") {
      setError("Enter your name first, so the studio knows who answered.");
      nameRef.current?.focus();
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await decideApprovalAction(token, {
        name: name.trim(),
        status,
        note: withNote?.trim() || null,
        cards: targets.map(({ id, version_number }) => ({ id, version_number })),
      });
      if (result.error || !result.approval) {
        setError(result.error ?? "Unable to send your answer");
        return;
      }
      setCards(result.approval.cards);
      setAsking(null);
      setNote("");
    });
  };

  if (cards.length === 0) {
    return <p className={styles.done}>Nothing is waiting for your review right now.</p>;
  }

  return (
    <div className={styles.review}>
      {waiting.length > 0 ? (
        <div className={styles.bar}>
          <label className={styles.name}>
            Your name
            <input
              ref={nameRef}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={100}
              autoComplete="name"
            />
          </label>
          {waiting.length > 1 && (
            <button
              type="button"
              className={styles.approve}
              disabled={isPending}
              onClick={() => answer(waiting, "approved")}
            >
              Approve all ({waiting.length})
            </button>
          )}
        </div>
      ) : (
        <p className={styles.done} role="status">
          Thank you. {initial.agency_name} has your answer.
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <ul className={styles.cards} data-single={cards.length === 1}>
        {cards.map((card, index) => (
          <li key={card.id} className={styles.card} data-status={card.status}>
            <div className={styles.body} style={card.type === "note" && card.color ? { background: card.color } : undefined}>
              <CardBody card={card} token={token} />
            </div>
            <div className={styles.foot}>
              <p className={styles.status}>
                {STATUS[card.status] ?? card.status} · version {card.version_number}
              </p>
              {card.note && <p className={styles.feedback}>“{card.note}”</p>}
              {card.status === "pending" &&
                (asking === card.id ? (
                  <form
                    className={styles.changes}
                    onSubmit={(event) => {
                      event.preventDefault();
                      answer([card], "changes_requested", note);
                    }}
                  >
                    <label>
                      What should change?
                      <textarea
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        maxLength={2000}
                        rows={3}
                        required
                        autoFocus
                      />
                    </label>
                    <div className={styles.actions}>
                      <button type="submit" className={styles.approve} disabled={isPending}>
                        Send
                      </button>
                      <button type="button" className={styles.secondary} onClick={() => setAsking(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.approve}
                      disabled={isPending}
                      aria-label={cards.length > 1 ? `Approve option ${index + 1}` : undefined}
                      onClick={() => answer([card], "approved")}
                    >
                      <Check aria-hidden="true" /> Approve
                    </button>
                    <button
                      type="button"
                      className={styles.secondary}
                      disabled={isPending}
                      aria-label={cards.length > 1 ? `Request changes to option ${index + 1}` : undefined}
                      onClick={() => {
                        setNote("");
                        setAsking(card.id);
                      }}
                    >
                      <MessageSquare aria-hidden="true" /> Request changes
                    </button>
                  </div>
                ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ApprovalReview;
