/**
 * page.tsx - Binx for marketing teams
 *
 * Use-case landing page for the "marketing teams" segment. Leans on leads
 * and pipeline, AI assist for drafting, and running several client
 * campaigns from one place.
 *
 * @module apps/binx-web/src/app/(marketing)/for/marketing-teams/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { CalendarCheck, LayoutGrid, Sparkles, Users } from "lucide-react";

import { breadcrumbJsonLd, marketingOpenGraph, SITE } from "@/lib/site";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../../marketing.module.scss";

const TITLE = "For marketing teams";
// The searchable <title>; TITLE stays the short breadcrumb name.
const SEO_TITLE = "Client portal for marketing teams";
const DESCRIPTION =
  "Binx for marketing teams: AI lead prospecting, signable proposals, campaign boards per client, AI drafts and a portal that keeps clients in the loop.";

export const metadata: Metadata = {
  title: SEO_TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/for/marketing-teams" },
  ...marketingOpenGraph(SEO_TITLE, DESCRIPTION, "/for/marketing-teams"),
};

const CAPABILITIES = [
  {
    icon: CalendarCheck,
    title: "A pipeline you can keep full",
    text: "Let the AI prospector find businesses that match your ideal client, save the search, then track each lead by stage and owner and send a signable proposal when it's warm.",
  },
  {
    icon: LayoutGrid,
    title: "One board per client, per campaign",
    text: "Run each retainer or campaign as its own project, with tasks, due dates and an owner — instead of one long list nobody trusts.",
  },
  {
    icon: Sparkles,
    title: "AI for the writing you do daily",
    text: "Draft a client-ready project update or a lead's first-touch summary in a click, with a monthly budget your team controls.",
  },
  {
    icon: Users,
    title: "Clients see progress without a call",
    text: "A portal per client shows where campaigns stand and what's been delivered — fewer status calls, more time on the work.",
  },
];

const FAQ = [
  {
    q: "Does the AI assist replace our own drafting, or just speed it up?",
    a: "It drafts a starting point — a project update or a lead's first-touch summary — that your team reviews and sends. Nothing goes to a client without someone on your side signing off.",
  },
  {
    q: "Can we run multiple client campaigns without losing track of any of them?",
    a: "Yes — each retainer or campaign is its own project with its own board, so leads, active campaigns and overdue invoices all show up together on one dashboard instead of scattered across tools.",
  },
  {
    q: "How do we get into a client's ad and social accounts?",
    a: "Ask for them from the client's page: Google Ads, Facebook and Instagram, TikTok, LinkedIn, their website and more. The client gets short steps to add your team under your own login, and you can ask for access to be removed when the work ends. Binx never asks for or stores their passwords.",
  },
  {
    q: "Is there a free plan to try it on one client first?",
    a: "Yes — no card, no time limit, capped on clients and leads so you can run a real pipeline and one campaign through it before deciding.",
  },
];

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: { "@type": "Answer", text: item.a },
  })),
};

const MarketingTeamsPage = () => {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            faqJsonLd,
            breadcrumbJsonLd(TITLE, "/for/marketing-teams"),
          ]),
        }}
      />

      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.container}>
          <div className={styles.heroInner}>
            <span className={styles.eyebrow}>For marketing teams</span>
            <h1 className={styles.h1}>
              Run every client&apos;s campaigns from one pipeline.
            </h1>
            <p className={styles.lead}>
              {SITE.name} gives a marketing team a real lead pipeline, a project
              board per client or campaign, and a portal that answers the
              &quot;where are we&quot; question before the client has to ask.
            </p>
            <div className={`${styles.btnRow} ${styles.heroActions}`}>
              <Link href="/auth/signup" className={styles.btnPrimary}>
                Get started free
              </Link>
              <Link href="/features" className={styles.btnGhost}>
                See everything it does
              </Link>
            </div>
            <p className={styles.heroNote}>
              Free plan available · no card required.
            </p>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <span className={styles.eyebrow}>Built around the work</span>
            <h2 className={styles.h2}>
              From the first lead to the monthly report.
            </h2>
          </div>
          <div className={styles.grid}>
            {CAPABILITIES.map(({ icon: Icon, title, text }) => (
              <article key={title} className={styles.card}>
                <span className={styles.cardIcon}>
                  <Icon aria-hidden="true" />
                </span>
                <h3 className={styles.cardTitle}>{title}</h3>
                <p className={styles.cardText}>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionDark}`}>
        <div className={styles.container}>
          <div className={styles.split}>
            <div className={styles.splitBody}>
              <span className={`${styles.eyebrow} ${styles.eyebrowOnDark}`}>
                Multiple clients, one view
              </span>
              <h2 className={styles.h3}>
                Every retainer, one place to check on.
              </h2>
              <p className={styles.leadOnDark}>
                Keep every client in one workspace. Leads, active campaigns and
                overdue invoices all show up on one dashboard, so nothing slips
                because it was in a different tab.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <span className={styles.eyebrow}>Questions</span>
            <h2 className={styles.h2}>Before you switch.</h2>
          </div>
          <div className={styles.faq}>
            {FAQ.map((item) => (
              <div key={item.q} className={styles.faqItem}>
                <h3 className={styles.faqQ}>{item.q}</h3>
                <p className={styles.faqA}>{item.a}</p>
              </div>
            ))}
          </div>
          <p className={styles.faqRelated}>
            Coming from a CRM like Dubsado? See the{" "}
            <Link href="/alternatives/dubsado">Dubsado alternative</Link> page,
            or <Link href="/pricing">check the plans</Link>.
          </p>
        </div>
      </section>

      <MarketingCta
        heading="Put your next campaign on a board."
        sub="Free plan, no card, no time limit."
      />
    </>
  );
};

export default MarketingTeamsPage;
