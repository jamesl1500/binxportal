/**
 * page.tsx - Founding studios
 *
 * The launch offer for the first design and branding studios. Terms live in
 * lib/founding.ts; the page is a 404 once the offer closes.
 *
 * @module apps/binx-web/src/app/(marketing)/founding-studios/page.tsx
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { FOUNDING, FOUNDING_MAILTO, FOUNDING_PATH } from "@/lib/founding";
import { breadcrumbJsonLd, marketingOpenGraph, PLANS, SITE } from "@/lib/site";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../marketing.module.scss";

const TITLE = "Founding studios: six months free";
const DESCRIPTION = `We're looking for ${FOUNDING.places} design and branding studios to use Binx with a real client. ${FOUNDING.months} months of Starter free, set up with you, no card.`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: FOUNDING_PATH },
  ...marketingOpenGraph(TITLE, DESCRIPTION, FOUNDING_PATH),
};

const starter = PLANS.find((plan) => plan.name === "Starter")!;

const QUESTIONS = [
  {
    q: "What happens after six months?",
    a: `You move to the Free plan unless you choose to pay for Starter ($${starter.price} a month). We never take a card up front, so nothing can renew by accident. If you're over a Free limit, nothing is deleted: you just can't add more of that item.`,
  },
  {
    q: "Do we have to write a testimonial?",
    a: "No. If it helped, we'll ask, and we'd like it in your own words, good and bad. If you do give one, we'll say you had the plan free.",
  },
  {
    q: "Who is it for?",
    a: "Design and branding studios of roughly two to ten people, with a client project starting in the next month or so. If you'd only be looking around, the Free plan is a better place to start.",
  },
];

const FoundingStudiosPage = () => {
  if (!FOUNDING.open) notFound();
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd("Founding studios", FOUNDING_PATH)) }}
      />
      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.container}>
          <div className={styles.heroInner}>
            <span className={styles.eyebrow}>Founding studios</span>
            <h1 className={styles.h1}>Six months free, for {FOUNDING.places} studios who&apos;ll tell us the truth.</h1>
            <p className={styles.lead}>
              {SITE.name} is new. We want a small group of design and branding studios using it on real client work,
              so we can fix what gets in your way first.
            </p>
            <div className={`${styles.btnRow} ${styles.heroActions}`}>
              <a href={FOUNDING_MAILTO} className={styles.btnPrimary}>
                Apply by email
              </a>
              <Link href="/demo" className={styles.btnGhost}>
                Try the demo first
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <div className={styles.container}>
          <div className={styles.split}>
            <div className={styles.splitBody}>
              <h2 className={styles.h3}>What you get</h2>
              <ul className={styles.splitList}>
                <li>
                  {FOUNDING.months} months of Starter, normally ${starter.price} a month, with no card
                </li>
                <li>Your first project set up with you, using your own work and branding</li>
                <li>A direct line to the people building it</li>
              </ul>
            </div>
            <div className={styles.splitBody}>
              <h2 className={styles.h3}>What we ask</h2>
              <ul className={styles.splitList}>
                <li>Run one real client project through it, including an approval</li>
                <li>Two short calls: one after the first week, one after the first month</li>
                <li>Honest feedback, especially when something annoys you</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>Before you apply.</h2>
          </div>
          <div className={styles.faq}>
            {QUESTIONS.map((item) => (
              <div key={item.q} className={styles.faqItem}>
                <h3 className={styles.faqQ}>{item.q}</h3>
                <p className={styles.faqA}>{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <MarketingCta
        heading="Got a project starting soon?"
        sub="Tell us about your studio and how clients approve work today."
        primary={{ href: FOUNDING_MAILTO, label: "Apply by email" }}
        secondary={{ href: "/auth/signup", label: "Start on the Free plan" }}
      />
    </>
  );
};

export default FoundingStudiosPage;
