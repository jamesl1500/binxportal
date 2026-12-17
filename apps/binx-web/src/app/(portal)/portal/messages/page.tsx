/**
 * page.tsx - Portal Messages
 *
 * The client's message threads with the agency team. Selecting one routes to
 * `/portal/messages/{id}`.
 *
 * @module apps/binx-web/src/app/(portal)/portal/messages/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { getPortalContext, getPortalConversations } from "@/lib/portal";
import PortalMessages from "@/components/portal/PortalMessages/PortalMessages";
import PortalPageHeader from "@/components/portal/PortalPageHeader/PortalPageHeader";

import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Messages" };

const PortalMessagesPage = async () => {
  const user = await getCurrentUser();
  if (!user) redirect("/portal/login");

  // The contact's own id — in a staff preview, the previewed contact's —
  // decides which bubbles are "theirs".
  const [conversations, context] = await Promise.all([
    getPortalConversations(),
    getPortalContext(),
  ]);
  const viewerId = context?.contact.user_id ?? user.id;

  return (
    <div className={styles.page}>
      <PortalPageHeader
        eyebrow="Messages"
        title="Messages"
        subtitle="Questions, feedback and files — straight to the people doing the work."
      />
      <PortalMessages conversations={conversations} currentUserId={viewerId} />
    </div>
  );
};

export default PortalMessagesPage;
