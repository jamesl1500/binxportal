/**
 * page.tsx - Portal Conversation
 *
 * One thread, deep-linkable. Server-fetches the conversation + its messages
 * so the thread pane renders immediately; a bad id 404s.
 *
 * @module apps/binx-web/src/app/(portal)/portal/messages/[conversationId]/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { AuthApiError, getCurrentUser } from "@/lib/auth";
import {
  getPortalContext,
  getPortalConversation,
  getPortalConversations,
  getPortalMessages,
} from "@/lib/portal";
import PortalMessages from "@/components/portal/PortalMessages/PortalMessages";
import PortalPageHeader from "@/components/portal/PortalPageHeader/PortalPageHeader";

import styles from "../page.module.scss";

export const metadata: Metadata = { title: "Messages" };

interface PortalConversationPageProps {
  params: Promise<{ conversationId: string }>;
}

const PortalConversationPage = async ({
  params,
}: PortalConversationPageProps) => {
  const { conversationId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/portal/login");

  let detail;
  let messages;
  let conversations;
  let context;
  try {
    // The sidebar's conversation list loads alongside the thread, not after it.
    [detail, messages, conversations, context] = await Promise.all([
      getPortalConversation(conversationId),
      getPortalMessages(conversationId),
      getPortalConversations(),
      getPortalContext(),
    ]);
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) {
      notFound();
    }
    throw error;
  }

  return (
    <div className={styles.page}>
      <PortalPageHeader eyebrow="Messages" title="Messages" />
      <PortalMessages
        conversations={conversations}
        activeId={conversationId}
        activeTitle={detail.title}
        participants={detail.participants}
        initialMessages={messages}
        // In a staff preview, the previewed contact's own bubbles.
        currentUserId={context?.contact.user_id ?? user.id}
      />
    </div>
  );
};

export default PortalConversationPage;
