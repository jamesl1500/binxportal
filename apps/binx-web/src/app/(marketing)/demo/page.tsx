/**
 * page.tsx - Live demo
 *
 * Try Binx with no signup: the visitor plays a studio's client, picks a logo
 * and signs the proposal, then sees what the studio sees. The studio, the
 * client and the work are made up, and nothing is sent or saved.
 *
 * @module apps/binx-web/src/app/(marketing)/demo/page.tsx
 */
import type { Metadata } from "next";

import { breadcrumbJsonLd, marketingOpenGraph, SITE } from "@/lib/site";
import InteractiveDemo from "@/components/marketing/InteractiveDemo/InteractiveDemo";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../marketing.module.scss";

const PATH = "/demo";
const TITLE = "Live demo: be your own client";
const DESCRIPTION =
  "Try client approvals in about a minute, no signup. Review three logos as the client, sign the proposal, then see what your studio would see.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: PATH },
  ...marketingOpenGraph(TITLE, DESCRIPTION, PATH),
};

const DemoPage = () => (
  <>
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd("Live demo", PATH)) }}
    />
    <section className={styles.hero}>
      <div className={styles.heroGlow} aria-hidden="true" />
      <div className={styles.container}>
        <div className={styles.heroInner}>
          <span className={styles.eyebrow}>Live demo · no signup</span>
          <h1 className={styles.h1}>Be the client for a minute.</h1>
          <p className={styles.lead}>
            You run a bakery. Your design studio has sent three logos to look at. Answer them, sign for the next
            phase, then see what lands on the studio&apos;s side.
          </p>
        </div>
        <InteractiveDemo />
      </div>
    </section>
    <MarketingCta
      heading="Now send your own work."
      sub={`${SITE.name} is free for your first three clients. No card, no time limit.`}
      primary={{ href: "/auth/signup", label: "Get started free" }}
      secondary={{ href: "/client-approvals", label: "How approvals work" }}
    />
  </>
);

export default DemoPage;
