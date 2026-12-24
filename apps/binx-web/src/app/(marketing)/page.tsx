/**
 * page.tsx - Marketing home
 *
 * The landing page, led by client approvals: hero, what goes wrong without
 * them, how a sign-off works, a closer look, then the rest of the client job
 * as the reason to stay.
 *
 * @module apps/binx-web/src/app/(marketing)/page.tsx
 * @author Binx Portal
 */
import { Fragment } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, FileSignature, LayoutGrid, MailQuestion, MessagesSquare, Receipt, Repeat2, Users } from "lucide-react";

import { FOUNDING, FOUNDING_PATH } from "@/lib/founding";
import { PLATFORM_FEE_LABEL } from "@/lib/payment-fees";
import { SITE, marketingOpenGraph, softwareApplicationJsonLd } from "@/lib/site";
import FeatureMarquee from "@/components/marketing/FeatureMarquee/FeatureMarquee";
import HeroStage from "@/components/marketing/HeroStage/HeroStage";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";
import UseCaseShowcase from "@/components/marketing/UseCaseShowcase/UseCaseShowcase";

import styles from "./marketing.module.scss";

export const metadata: Metadata = {
  title: { absolute: SITE.title },
  description: SITE.description,
  alternates: { canonical: "/" },
  ...marketingOpenGraph(SITE.title, SITE.description, "/"),
};

const PROBLEMS = [
  {
    icon: MailQuestion,
    title: "“Which one did we approve?”",
    text: "The answer is in an email from March, attached to a file called final_v3. Two people remember it differently.",
  },
  {
    icon: MessagesSquare,
    title: "Feedback in five places",
    text: "A text, a call, a comment on the PDF and a forwarded thread. You turn it into one list, then hope it's complete.",
  },
  {
    icon: Repeat2,
    title: "One more small change",
    text: "Without a clear yes on record, every round can be reopened, and the extra hours are hard to charge for.",
  },
];

const STEPS = [
  {
    index: "01",
    title: "Show the options",
    text: "Put designs, copy or files on the project's canvas. Group them in a column when you want an answer on each.",
  },
  {
    index: "02",
    title: "Send a link",
    text: "Your client opens it on any device and sees only what you sent. No account, no password, no app.",
  },
  {
    index: "03",
    title: "Get the answer",
    text: "They approve or ask for changes with a note. You're told right away, and the yes stays tied to that version.",
  },
];

const REST = [
  {
    icon: Users,
    title: "A portal in your branding",
    text: "One place for each client to see progress, files, messages, proposals and invoices.",
    href: "/free-client-portal",
  },
  {
    icon: FileSignature,
    title: "Proposals they sign online",
    text: "Built from your services. A signature can set up the client, the deposit invoice and the project.",
    href: "/proposal-software",
  },
  {
    icon: LayoutGrid,
    title: "A canvas for every project",
    text: "Moodboards, notes and files together, with to-do lists that are your team's real tasks.",
    href: "/visual-canvas",
  },
  {
    icon: Receipt,
    title: "Invoices paid online",
    text: "Clients pay from the portal into your own Stripe account. Binx takes no fee on paid plans.",
    href: "/pricing",
  },
];

const FEATURE_LIST = [
  "Client approvals with version history",
  "Approval links that need no account",
  "Branded client portal",
  "Proposals with e-signature and signed PDF",
  "Visual project canvas",
  "Tasks and Kanban boards",
  "Shared files and messages",
  "Photo and video uploads from clients",
  "Access to client accounts without passwords",
  "Invoices paid through your own Stripe account",
  "Recurring invoices for retainers",
  "Lead portals",
  "Services catalog",
  "AI lead prospecting",
];

const FAQ = [
  {
    q: "Do my clients need an account?",
    a: "Not to approve work: they can answer from a link you send. If you'd like them to have a portal with files, messages and invoices, you can invite them to one. It's free for them either way.",
  },
  {
    q: "What does it cost?",
    a: `The Free plan covers 3 clients and 3 active projects, with no card and no time limit. Binx keeps ${PLATFORM_FEE_LABEL} of invoices paid online on that plan. Paid plans start at $49 a month and have no Binx fee.`,
  },
  {
    q: "Do I have to move everything over?",
    a: "No. Start with one project and send one design for approval. You can bring in clients, services and the rest from a spreadsheet later.",
  },
  {
    q: "Is it only for design studios?",
    a: "It's built with small design and branding studios in mind. Marketing teams and freelance groups who show clients work will find it fits them too.",
  },
];

const jsonLd = [
  softwareApplicationJsonLd(FEATURE_LIST),
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  },
];

// The headline, word by word, for the staggered entrance. "yes" is apart
// from the rest so it can carry the underline.
const BEFORE_YES = ["Get", "a", "clear"];
const AFTER_YES = ["from", "every", "client."];

const HomePage = () => {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className={`${styles.hero} ${styles.heroHome}`}>
        {/* Slow-drifting colour fields + a faint dot grid behind the copy. */}
        <div className={styles.aurora} aria-hidden="true">
          <span className={styles.auroraA} />
          <span className={styles.auroraB} />
          <span className={styles.auroraC} />
        </div>
        <div className={styles.heroGrid} aria-hidden="true" />

        <div className={styles.container}>
          <div className={styles.heroInner}>
            {FOUNDING.open && (
              <Link href={FOUNDING_PATH} className={styles.announce}>
                <span className={styles.announceDot} aria-hidden="true" />
                <span className={styles.announceTag}>Offer</span>
                Founding studios: {FOUNDING.months} months free
                <ArrowRight aria-hidden="true" />
              </Link>
            )}
            <h1 className={`${styles.h1} ${styles.heroTitle}`}>
              {/* Spaces sit between the inline-block word spans, not inside
                  them: trailing whitespace in an inline-block is dropped. */}
              {BEFORE_YES.map((word, i) => (
                <Fragment key={word}>
                  <span className={styles.word} style={{ "--i": i } as React.CSSProperties}>
                    {word}
                  </span>{" "}
                </Fragment>
              ))}
              <span
                className={`${styles.word} ${styles.flourish}`}
                style={{ "--i": BEFORE_YES.length } as React.CSSProperties}
              >
                <em>yes</em>
                <svg viewBox="0 0 200 18" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id="hero-flourish-gradient" x1="0" x2="1" y1="0" y2="0">
                      <stop offset="0%" stopColor="#6366f1" />
                      <stop offset="55%" stopColor="#a855f7" />
                      <stop offset="100%" stopColor="#f59e0b" />
                    </linearGradient>
                  </defs>
                  <path pathLength={1} d="M3 13 C 45 3, 95 3, 135 9 S 185 14, 197 6" />
                </svg>
              </span>
              {AFTER_YES.map((word, i) => (
                <Fragment key={word}>
                  {" "}
                  <span
                    className={styles.word}
                    style={{ "--i": BEFORE_YES.length + 1 + i } as React.CSSProperties}
                  >
                    {word}
                  </span>
                </Fragment>
              ))}
            </h1>
            <p className={`${styles.lead} ${styles.heroLead}`}>
              Send your designs and get an answer on each one, tied to the exact version your client saw. {SITE.name}{" "}
              gives small studios sign-off, a client portal, proposals and invoices in one place.
            </p>
            <div className={`${styles.btnRow} ${styles.heroActions}`}>
              <Link href="/auth/signup" className={styles.btnPrimary}>
                Get started free <ArrowRight aria-hidden="true" />
              </Link>
              <Link href="/demo" className={styles.btnGhost}>
                Try it as your client
              </Link>
            </div>
            <p className={styles.heroNote}>Free for your first three clients. No card needed.</p>
          </div>

          <HeroStage />
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <span className={styles.eyebrow}>Sound familiar?</span>
            <h2 className={styles.h2}>The design is done. The yes isn&apos;t.</h2>
          </div>
          <div className={styles.grid}>
            {PROBLEMS.map(({ icon: Icon, title, text }) => (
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
          <div className={styles.sectionHead}>
            <span className={`${styles.eyebrow} ${styles.eyebrowOnDark}`}>How it works</span>
            <h2 className={styles.h2}>From first draft to signed off.</h2>
          </div>
          <ol className={styles.steps}>
            {STEPS.map((step) => (
              <li key={step.index} className={styles.step}>
                <span className={styles.stepIndex}>{step.index}</span>
                <h3 className={styles.stepTitle}>{step.title}</h3>
                <p className={styles.stepText}>{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.split}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>For your studio</span>
              <h2 className={styles.h3}>Always know what was approved.</h2>
              <p className={styles.cardText}>
                Your board shows what&apos;s approved, what&apos;s waiting and what came back. Change a card after
                it&apos;s approved and it needs a new yes, while the version they agreed to stays in its history.
              </p>
              <ul className={styles.splitList}>
                <li>Send one design, or a column of options</li>
                <li>See who answered, when, and on which version</li>
                <li>
                  <Link href="/client-approvals">How approvals work →</Link>
                </li>
              </ul>
            </div>
            <div className={styles.splitMedia}>
              <Image
                src="/marketing/canvas.webp"
                alt="A project canvas with a column of logo directions out for review, a launch checklist of project tasks, a moodboard card, notes, a link and a PDF."
                width={1600}
                height={1138}
                sizes="(min-width: 900px) 32rem, 100vw"
              />
            </div>
          </div>

          <div className={`${styles.split} ${styles.splitAlt}`}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>For your clients</span>
              <h2 className={styles.h3}>One place for everything you&apos;ve sent.</h2>
              <p className={styles.cardText}>
                When a link isn&apos;t enough, invite them to a portal with your name and logo on it. They see how the
                project is going, and nothing you haven&apos;t shared.
              </p>
              <ul className={styles.splitList}>
                <li>Progress, files and messages together</li>
                <li>Proposals to sign and invoices to pay</li>
                <li>View it as your client before you invite them</li>
              </ul>
            </div>
            <div className={styles.splitMedia}>
              <Image
                src="/marketing/portal.webp"
                alt="A client's portal view of a project: progress bar, task counts and timeline."
                width={1600}
                height={1138}
                sizes="(min-width: 900px) 32rem, 100vw"
              />
            </div>
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <span className={styles.eyebrow}>The rest of the job</span>
            <h2 className={styles.h2}>Start with approvals. Stay for the rest.</h2>
            <p className={styles.lead}>
              Use as much or as little as you like. It&apos;s all in the same place when you want it.
            </p>
          </div>
          <div className={styles.gridTwo}>
            {REST.map(({ icon: Icon, title, text, href }) => (
              <Link key={title} href={href} className={`${styles.card} ${styles.cardLink}`}>
                <span className={styles.cardIcon}>
                  <Icon aria-hidden="true" />
                </span>
                <h3 className={styles.cardTitle}>{title}</h3>
                <p className={styles.cardText}>{text}</p>
              </Link>
            ))}
          </div>
          <Link href="/features" className={styles.faqFooterLink}>
            See everything it does →
          </Link>
        </div>
      </section>

      <FeatureMarquee items={FEATURE_LIST} label="What Binx does" />

      <UseCaseShowcase />

      {FOUNDING.open && (
        <section className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHead}>
              <span className={styles.eyebrow}>Founding studios</span>
              <h2 className={styles.h2}>
                {FOUNDING.months} months free for the first {FOUNDING.places} studios.
              </h2>
              <p className={styles.lead}>
                {SITE.name} is new, and we&apos;d like to get it right with people who do this work. Use it on one real
                client project, tell us what gets in your way, and we&apos;ll set it up with you.
              </p>
              <Link href={FOUNDING_PATH} className={styles.faqFooterLink}>
                See what&apos;s included →
              </Link>
            </div>
          </div>
        </section>
      )}

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>Before you start.</h2>
          </div>
          <div className={styles.faq}>
            {FAQ.map((item) => (
              <div key={item.q} className={styles.faqItem}>
                <h3 className={styles.faqQ}>{item.q}</h3>
                <p className={styles.faqA}>{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <MarketingCta
        heading="Send your next design for a clear yes."
        sub="Free for your first three clients. No card, no time limit."
        secondary={{ href: "/demo", label: "Try the live demo" }}
      />
    </>
  );
};

export default HomePage;
