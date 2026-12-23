/**
 * PortalProjectTabs.tsx
 *
 * Sub-nav for a client-portal project's pages: the read-only overview
 * (progress, timeline), the read-only task board, the shared collaboration
 * canvas, and the files the client has added. Mirrors staff's ProjectTabs —
 * same active-tab pattern via `usePathname` — but trimmed to what a client
 * should see (no Team/Settings).
 *
 * @module apps/binx-web/src/components/navigation/PortalProjectTabs/PortalProjectTabs.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import styles from "./PortalProjectTabs.module.scss";

interface PortalProjectTabsProps {
  projectId: string;
}

const PortalProjectTabs = ({ projectId }: PortalProjectTabsProps) => {
  const pathname = usePathname();
  const base = `/portal/projects/${projectId}`;

  const tabs = [
    { href: base, label: "Overview" },
    { href: `${base}/board`, label: "Board" },
    { href: `${base}/canvas`, label: "Canvas" },
    { href: `${base}/files`, label: "Files" },
    { href: `${base}/kickoff`, label: "Kickoff" },
  ];

  // Keep the active tab in view when the row scrolls on a narrow phone.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [pathname]);

  return (
    <nav ref={navRef} className={styles.tabs} aria-label="Project">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          className={styles.tab}
          data-active={pathname === tab.href}
          aria-current={pathname === tab.href ? "page" : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
};

export default PortalProjectTabs;
