/**
 * PortalMessages.tsx
 *
 * The client portal's two-pane messaging view: the client's threads on the
 * left, the selected thread + a composer on the right. Deliberately lighter
 * than the staff `MessagingInbox` — no websocket, no shared store. It loads
 * on navigation, polls the open thread every 15s while the tab is visible
 * (and catches up the moment it's shown again), and appends optimistically
 * on send. Staff messages and this client's own messages are distinguished
 * by `sender_kind`. The thread header shows who the client is talking to
 * (faces, names, job titles) and each message carries its sender's avatar,
 * served through the conversation-scoped portal avatar route.
 *
 * Relative ("5 minutes") and local ("Oct 7, 3:00 PM") times depend on the
 * viewer's clock and timezone, so they're filled in right after hydration
 * (the server render leaves them empty, same as LocalTime). Rendering them on
 * the server made hydration fail on every load — React then threw the server
 * HTML away and re-rendered, swallowing any click that landed in between.
 *
 * @module apps/binx-web/src/components/portal/PortalMessages/PortalMessages.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";
import { toast } from "sonner";

import {
  getPortalThreadAction,
  markPortalReadAction,
  sendPortalMessageAction,
} from "@/app/(portal)/portal/messages/actions";
import type { ConversationParticipant } from "@/lib/messaging-client";
import type { Conversation, Message } from "@/lib/portal";
import { portalParticipantAvatarUrl } from "@/lib/users-client";
import MessageAvatar from "@/components/messaging/MessageAvatar/MessageAvatar";
import { usePreviewLock } from "@/components/portal/PortalPreview/PortalPreviewProvider";

import styles from "./PortalMessages.module.scss";

interface PortalMessagesProps {
  conversations: Conversation[];
  activeId?: string | null;
  activeTitle?: string | null;
  initialMessages?: Message[];
  /** Active participants of the open thread, for the "who you're talking to" header + sender avatars. */
  participants?: ConversationParticipant[];
  currentUserId: string;
}

// Consecutive messages from one sender within this window share one avatar + name line.
const GROUP_WINDOW_MS = 5 * 60 * 1000;
export const POLL_MS = 15_000;

/** Same messages, same edits and deletions: a poll that found nothing new. */
function threadKey(messages: Message[]): string {
  return messages
    .map((m) => `${m.id}:${m.edited_at ?? ""}:${m.deleted_at ?? ""}`)
    .join("|");
}

function relTime(iso: string | null): string {
  if (!iso) return "";
  try {
    return formatDistanceToNowStrict(new Date(iso), { addSuffix: false });
  } catch {
    return "";
  }
}

const subscribe = () => () => {};

function timestamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const PortalMessages = ({
  conversations,
  activeId,
  activeTitle,
  initialMessages,
  participants = [],
  currentUserId,
}: PortalMessagesProps) => {
  // A staff "View portal as client" preview: look, don't act.
  const previewLock = usePreviewLock();
  const isClient = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [messages, setMessages] = useState<Message[]>(initialMessages ?? []);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Reseed when the active thread changes (route navigation swaps the prop).
  const [seededId, setSeededId] = useState<string | undefined>(undefined);
  if (activeId && activeId !== seededId) {
    setSeededId(activeId);
    setMessages(initialMessages ?? []);
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  // The poll compares against what's on screen without re-subscribing.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Opening a thread that had unread messages refreshes the route as well,
  // so its unread dot and the sidebar badge clear (both are server-rendered).
  const openedUnread =
    (conversations.find((c) => c.id === activeId)?.unread_count ?? 0) > 0;
  const openedUnreadRef = useRef(openedUnread);
  useEffect(() => {
    openedUnreadRef.current = openedUnread;
  }, [openedUnread]);

  useEffect(() => {
    if (!activeId) return;
    void markPortalReadAction(activeId, { refresh: openedUnreadRef.current });

    // Set on cleanup, so a poll still in flight when the client switches
    // threads can't drop the old thread's messages into the new one.
    let cancelled = false;
    let inFlight = false;
    const poll = async () => {
      // A hidden tab doesn't poll: no requests from a portal left open in
      // the background. It catches up as soon as it's shown again.
      if (inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const result = await getPortalThreadAction(activeId);
        if (cancelled || !result.messages) return;
        const previous = messagesRef.current;
        if (threadKey(result.messages) === threadKey(previous)) return;
        setMessages(result.messages);
        // They've seen it arrive, so it isn't unread.
        const seen = new Set(previous.map((m) => m.id));
        if (
          result.messages.some(
            (m) => !seen.has(m.id) && m.sender_id !== currentUserId,
          )
        ) {
          void markPortalReadAction(activeId);
        }
      } finally {
        inFlight = false;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void poll();
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeId, currentUserId]);

  const participantById = new Map(participants.map((p) => [p.user_id, p]));
  const others = participants.filter((p) => p.user_id !== currentUserId);

  const avatarSrc = (userId: string | null): string | null => {
    const participant = userId ? participantById.get(userId) : undefined;
    if (!activeId || !participant?.has_avatar) return null;
    return portalParticipantAvatarUrl(
      activeId,
      participant.user_id,
      participant.avatar_version,
    );
  };

  const handleSend = async () => {
    const text = body.trim();
    if (!text || sending || !activeId) return;
    setSending(true);
    setBody("");
    const result = await sendPortalMessageAction(activeId, text);
    setSending(false);
    if (result.error) {
      toast.error(result.error);
      setBody(text);
      return;
    }
    if (result.message) setMessages((prev) => [...prev, result.message!]);
  };

  return (
    <div className={styles.wrap} data-has-thread={Boolean(activeId)}>
      <aside className={styles.list}>
        <h2 className={styles.listHeading}>Conversations</h2>
        {conversations.length === 0 ? (
          <p className={styles.empty}>
            No messages yet. Your account team will start a thread here.
          </p>
        ) : (
          <ul>
            {conversations.map((conversation) => (
              <li key={conversation.id}>
                <Link
                  href={`/portal/messages/${conversation.id}`}
                  className={styles.row}
                  data-active={conversation.id === activeId}
                  data-unread={conversation.unread_count > 0}
                >
                  <span className={styles.rowTop}>
                    <span className={styles.rowTitle}>
                      {conversation.title}
                    </span>
                    <span className={styles.rowTime}>
                      {isClient ? relTime(conversation.last_message_at) : null}
                    </span>
                  </span>
                  <span className={styles.rowPreview}>
                    {conversation.last_message_preview ?? "No messages yet"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section className={styles.thread}>
        {!activeId ? (
          <p className={styles.placeholder}>Select a conversation.</p>
        ) : (
          <>
            <header className={styles.threadHeader}>
              <Link href="/portal/messages" className={styles.back}>
                ← Conversations
              </Link>
              <div className={styles.threadHeading}>
                {others.length > 0 && (
                  <div className={styles.avatarStack}>
                    {others.slice(0, 4).map((p) => (
                      <MessageAvatar
                        key={p.user_id}
                        name={p.full_name}
                        src={avatarSrc(p.user_id)}
                        className={styles.stackAvatar}
                      />
                    ))}
                  </div>
                )}
                <div className={styles.threadHeadingText}>
                  <h2 className={styles.threadTitle}>{activeTitle}</h2>
                  {others.length > 0 && (
                    <p className={styles.people}>
                      With{" "}
                      {others.map((p, index) => (
                        <span key={p.user_id}>
                          {index > 0 && ", "}
                          <span className={styles.personName}>
                            {p.full_name}
                          </span>
                          {p.job_title && (
                            <span className={styles.personTitle}>
                              {" "}
                              · {p.job_title}
                            </span>
                          )}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              </div>
            </header>

            <div className={styles.messages}>
              {messages.length === 0 ? (
                <p className={styles.placeholder}>
                  No messages yet — say hello.
                </p>
              ) : (
                messages.map((message, index) => {
                  const mine = message.sender_id === currentUserId;
                  const previous = messages[index - 1];
                  const grouped =
                    previous !== undefined &&
                    previous.sender_id === message.sender_id &&
                    new Date(message.created_at).getTime() -
                      new Date(previous.created_at).getTime() <
                      GROUP_WINDOW_MS;
                  return (
                    <div
                      key={message.id}
                      className={styles.message}
                      data-mine={mine}
                      data-grouped={grouped}
                    >
                      <div className={styles.gutter}>
                        {!grouped && (
                          <MessageAvatar
                            name={message.sender_name}
                            src={avatarSrc(message.sender_id)}
                          />
                        )}
                      </div>
                      <div className={styles.content}>
                        {!grouped && (
                          <div className={styles.messageMeta}>
                            <span className={styles.sender}>
                              {mine ? "You" : message.sender_name}
                              {message.sender_kind === "client" && !mine && (
                                <span className={styles.clientTag}>Client</span>
                              )}
                            </span>
                            <span className={styles.time}>
                              {isClient ? timestamp(message.created_at) : null}
                            </span>
                          </div>
                        )}
                        {message.deleted_at ? (
                          <p className={styles.deleted}>Message deleted</p>
                        ) : (
                          <p
                            className={styles.body}
                            title={
                              grouped && isClient
                                ? timestamp(message.created_at)
                                : undefined
                            }
                          >
                            {message.body}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            <form
              className={styles.composer}
              onSubmit={(event) => {
                event.preventDefault();
                void handleSend();
              }}
            >
              <textarea
                className={styles.input}
                rows={2}
                placeholder="Write a message…"
                value={body}
                onChange={(event) => setBody(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void handleSend();
                  }
                }}
              />
              <button
                type="submit"
                className={styles.send}
                disabled={previewLock.locked || sending || !body.trim()}
                title={previewLock.reason}
              >
                Send
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
};

export default PortalMessages;
