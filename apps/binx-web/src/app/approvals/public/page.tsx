/**
 * Public Approval Page
 *
 * `/approvals/public?token=...`: where a client approves work, or asks for
 * changes, from a link the studio sent. One card or a column of options,
 * each shown as the exact version sent for review. No session: the token
 * alone scopes it, like a proposal's share link.
 *
 * @module apps/binx-web/src/app/approvals/public/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";

import { getPublicApproval, type PublicApproval } from "@/lib/approval-links";
import ApprovalReview from "@/components/approvals/ApprovalReview/ApprovalReview";

import styles from "./page.module.scss";

export const metadata: Metadata = {
  title: "Work to review",
  robots: { index: false, follow: false },
};

/** "#0a0a0b"-style colours only, so nothing else reaches the style attribute. */
function safeColor(color: string | null): string | undefined {
  return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : undefined;
}

const PublicApprovalPage = async ({ searchParams }: { searchParams: Promise<{ token?: string }> }) => {
  const { token } = await searchParams;
  const approval: PublicApproval | null = token ? await getPublicApproval(token).catch(() => null) : null;

  if (!token || !approval) {
    return (
      <main className={styles.page}>
        <div className={styles.notice}>
          <h1 className={styles.title}>This link isn&apos;t available</h1>
          <p className={styles.muted}>
            It may have expired or been turned off. Ask the studio that sent it for a new one.
          </p>
        </div>
      </main>
    );
  }

  const brand = safeColor(approval.brand_color);
  return (
    <main className={styles.page} style={brand ? ({ "--brand": brand } as React.CSSProperties) : undefined}>
      <div className={styles.shell}>
        <header className={styles.header}>
          {approval.has_logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a proxied, per-agency logo
            <img
              className={styles.logo}
              src={`/api/approvals/public/${encodeURIComponent(token)}/logo`}
              alt={approval.agency_name}
            />
          ) : (
            <span className={styles.agency}>{approval.agency_name}</span>
          )}
        </header>

        <div>
          <span className={styles.eyebrow}>{approval.project_name}</span>
          <h1 className={styles.title}>{approval.title ?? "Work to review"}</h1>
          {approval.requested_by_name && (
            <p className={styles.muted}>
              {approval.requested_by_name} from {approval.agency_name} would like your answer.
            </p>
          )}
        </div>

        <ApprovalReview token={token} initial={approval} />

        <footer className={styles.footer}>
          Sent with{" "}
          <a href="/client-approvals?utm_source=approval-link" target="_blank" rel="noopener">
            Binx Portal
          </a>
        </footer>
      </div>
    </main>
  );
};

export default PublicApprovalPage;
