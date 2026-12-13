/**
 * page.tsx - How it works
 *
 * The overview for prospective customers: the stages of working with a client,
 * in order, each linking to its step-by-step guide (./[guide]/page.tsx).
 *
 * @module apps/binx-web/src/app/(marketing)/how-it-works/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { GUIDES, HOW_IT_WORKS_PATH } from "@/lib/guides";
import { breadcrumbJsonLd, marketingOpenGraph } from "@/lib/site";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../marketing.module.scss";

const TITLE = "How it works";
const SEO_TITLE = "How Binx Portal works, step by step";
const DESCRIPTION =
  "Follow a client from first contact to final payment: set up your agency, win leads, send proposals, onboard clients, run projects and get paid.";

export const metadata: Metadata = {
  title: SEO_TITLE,
  description: DESCRIPTION,
  alternates: { canonical: HOW_IT_WORKS_PATH },
  ...marketingOpenGraph(SEO_TITLE, DESCRIPTION, HOW_IT_WORKS_PATH),
};

const HowItWorksPage = () => {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd(TITLE, HOW_IT_WORKS_PATH)) }}
      />

      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.container}>
          <div className={styles.heroInner}>
            <span className={styles.eyebrow}>{TITLE}</span>
            <h1 className={styles.h1}>From first contact to paid invoice.</h1>
            <p className={styles.lead}>
              Six short guides, in the order the work happens. Read them all, or jump to the part you care
              about.
            </p>
            <div className={`${styles.btnRow} ${styles.heroActions}`}>
              <Link href={`${HOW_IT_WORKS_PATH}/${GUIDES[0].slug}`} className={styles.btnPrimary}>
                Start with step 1
              </Link>
              <Link href="/auth/signup" className={styles.btnGhost}>
                Try it free
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.grid}>
            {GUIDES.map((guide, index) => (
              <Link
                key={guide.slug}
                href={`${HOW_IT_WORKS_PATH}/${guide.slug}`}
                className={`${styles.card} ${styles.guideCard}`}
              >
                <span className={styles.eyebrow}>Step {index + 1}</span>
                <h2 className={styles.cardTitle}>{guide.name}</h2>
                <p className={styles.cardText}>{guide.summary}</p>
                <span className={styles.cardLinkArrow}>
                  Read the guide <ArrowRight aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <MarketingCta
        heading="Easiest to learn by doing."
        sub="The Free plan has no time limit and needs no card."
      />
    </>
  );
};

export default HowItWorksPage;
