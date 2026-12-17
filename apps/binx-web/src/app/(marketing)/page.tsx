/**
 * page.tsx - Marketing home
 *
 * The landing page: hero, the lead-to-paid flow, what's new, the core
 * capabilities, a closer look at the pieces that matter most, and the
 * closing CTA.
 *
 * @module apps/binx-web/src/app/(marketing)/page.tsx
 * @author Binx Portal
 */
import { Fragment } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  CheckCheck,
  DoorOpen,
  FileSignature,
  LayoutDashboard,
  LayoutGrid,
  Library,
  Newspaper,
  PanelsTopLeft,
  Radar,
  Receipt,
  Users,
} from "lucide-react";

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

const FLOW = [
  {
    index: "01",
    title: "Find the lead",
    text: "Tell the AI prospector who you want to work with. It finds real businesses that fit, and you save the search to run again.",
  },
  {
    index: "02",
    title: "Send the proposal",
    text: "Build it from your services, attach the paperwork and share it in a lead portal. Once they sign, they're set up as a client.",
  },
  {
    index: "03",
    title: "Run the project",
    text: "Tasks, files and a visual canvas where clients review and approve the work, all inside a portal branded as yours.",
  },
  {
    index: "04",
    title: "Get paid",
    text: "Invoice from the project with the client's details already filled in. Connect your agency's own Stripe account and they can pay straight from the portal.",
  },
];

const NEW_FEATURES = [
  {
    icon: Radar,
    title: "AI lead prospector",
    text: "Describe your ideal client and Binx searches for real businesses that match. Save searches and rerun them whenever the pipeline runs low.",
  },
  {
    icon: DoorOpen,
    title: "Lead portals",
    text: "Give each prospect a branded page with their proposal and a thread for questions. When they sign, they become a client: portal invite, deposit invoice, project and kickoff.",
    href: "/client-onboarding",
  },
  {
    icon: FileSignature,
    title: "Proposals with binding e-sign",
    text: "Clients sign online with consent and a fingerprint of exactly what they saw. Countersign for the agency, and every party gets the signed record as a PDF.",
    href: "/proposal-software",
  },
  {
    icon: Library,
    title: "A services catalog",
    text: "Write each service once, with fixed, hourly or monthly pricing, then add it to proposals, invoices and retainers in a click, or import your price list.",
  },
  {
    icon: PanelsTopLeft,
    title: "A visual canvas for every project",
    text: "Notes, images, links, files, columns and boards inside boards, dragged in from a card rail. To-do lists on the canvas are your real project tasks, so ticking one moves it to Done on the Kanban.",
    href: "/visual-canvas",
  },
  {
    icon: CheckCheck,
    title: "Client approvals, column by column",
    text: "Send one card or a whole column of options for review. Clients approve or request changes from their portal, guided by a review bar, and every sign-off is pinned to the version they saw.",
    href: "/client-approvals",
  },
  {
    icon: LayoutDashboard,
    title: "A dashboard you arrange",
    text: "Drag, reorder and hide widgets until the home screen shows what you care about, including your tasks and one-click quick actions.",
  },
  {
    icon: Newspaper,
    title: "A team timeline",
    text: "One shared feed on the dashboard where the team posts updates, comments, reacts and @mentions each other. Owners and admins pin announcements that notify everyone, and the side rail flags this week's wins, meetings and work anniversaries.",
  },
];

const CAPABILITIES = [
  {
    icon: Radar,
    title: "Leads & AI prospecting",
    text: "Find prospects, give them a lead portal, and let a signed proposal turn them into a client without re-typing a thing.",
  },
  {
    icon: FileSignature,
    title: "Proposals",
    text: "Proposals built from your services, with documents attached, binding e-signatures and a signed PDF for both sides.",
  },
  {
    icon: Users,
    title: "Clients & portal",
    text: "A tidy record for every client, plus a live portal where they see projects, files, proposals and invoices.",
  },
  {
    icon: LayoutGrid,
    title: "Projects & canvas",
    text: "Kanban boards, project files and a visual canvas where to-do lists are real tasks and clients approve work in place.",
  },
  {
    icon: Receipt,
    title: "Invoicing",
    text: "Draft, send and track invoices with your numbering and terms. Connect Stripe and clients pay from the portal.",
  },
  {
    icon: LayoutDashboard,
    title: "Your dashboard",
    text: "A home screen you arrange yourself, with AI assist on hand to draft, summarise and score within a budget you set.",
  },
];

const FEATURE_LIST = [
  "AI lead prospecting with saved searches",
  "Proposals with binding e-signature, countersign and signed PDF",
  "Lead portals that turn a signed proposal into a client",
  "Services catalog for proposals, invoices and retainers",
  "Client portal",
  "Visual project canvas with columns, nested boards, links and files",
  "To-do lists on the canvas synced with project tasks",
  "Client approvals on cards or whole columns, with version history",
  "Project boards and shared files",
  "Invoicing with pay-from-portal",
  "Customizable drag-and-drop dashboard",
  "Team timeline with comments, reactions, @mentions and announcements",
];

// The headline, word by word, for the staggered entrance; "calm" and
// "place." are rendered separately so "calm" can carry the underline.
const HERO_WORDS = ["Run", "the", "whole", "agency", "from", "one"];

const HomePage = () => {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(softwareApplicationJsonLd(FEATURE_LIST)),
        }}
      />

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
            <Link href="/client-onboarding" className={styles.announce}>
              <span className={styles.announceDot} aria-hidden="true" />
              <span className={styles.announceTag}>New</span>
              Lead portals: one signature, one new client
              <ArrowRight aria-hidden="true" />
            </Link>
            <h1 className={`${styles.h1} ${styles.heroTitle}`}>
              {/* Spaces sit between the inline-block word spans, not inside
                  them: trailing whitespace in an inline-block is dropped. */}
              {HERO_WORDS.map((word, i) => (
                <Fragment key={word}>
                  <span className={styles.word} style={{ "--i": i } as React.CSSProperties}>
                    {word}
                  </span>{" "}
                </Fragment>
              ))}
              <span
                className={`${styles.word} ${styles.flourish}`}
                style={{ "--i": HERO_WORDS.length } as React.CSSProperties}
              >
                <em>calm</em>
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
              </span>{" "}
              <span className={styles.word} style={{ "--i": HERO_WORDS.length + 1 } as React.CSSProperties}>
                place.
              </span>
            </h1>
            <p className={`${styles.lead} ${styles.heroLead}`}>
              {SITE.name} takes you from the first lead to the final invoice.
              Find prospects with AI, send proposals they sign online, run
              projects they approve in a live portal, and get paid, all in one
              workspace.
            </p>
            <div className={`${styles.btnRow} ${styles.heroActions}`}>
              <Link href="/auth/signup" className={styles.btnPrimary}>
                Get started free <ArrowRight aria-hidden="true" />
              </Link>
              <Link href="/features" className={styles.btnGhost}>
                See everything it does
              </Link>
            </div>
            <p className={styles.heroNote}>
              Free plan available · no card required · your data stays yours.
            </p>
          </div>

          <HeroStage />
        </div>
      </section>

      <FeatureMarquee items={FEATURE_LIST} label="What Binx does" />

      <UseCaseShowcase />

      <section className={`${styles.section} ${styles.sectionDark}`}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <span className={`${styles.eyebrow} ${styles.eyebrowOnDark}`}>
              Lead to paid
            </span>
            <h2 className={styles.h2}>
              One thread from first hello to final invoice.
            </h2>
            <p className={`${styles.lead} ${styles.leadOnDark}`}>
              Every step picks up where the last one left off, so a lead&apos;s
              details become the proposal, the client, the project and the
              invoice without anyone re-typing them.
            </p>
          </div>
          <ol className={`${styles.steps} ${styles.stepsFour}`}>
            {FLOW.map((step) => (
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
          <div className={styles.sectionHead}>
            <span className={styles.eyebrow}>What&apos;s inside</span>
            <h2 className={styles.h2}>
              Win more work, and close the loop with clients.
            </h2>
            <p className={styles.lead}>
              {SITE.name} covers the parts of agency life that usually happen in
              other tools: finding clients, pitching them, and getting a clear
              yes on the work.
            </p>
          </div>

          <div className={styles.grid}>
            {NEW_FEATURES.map(({ icon: Icon, title, text, href }) => (
              <article key={title} className={styles.card}>
                <span className={styles.cardIcon}>
                  <Icon aria-hidden="true" />
                </span>
                <h3 className={styles.cardTitle}>{title}</h3>
                <p className={styles.cardText}>{text}</p>
                {href && (
                  <Link href={href} className={styles.cardLinkArrow}>
                    Learn more <ArrowRight aria-hidden="true" />
                  </Link>
                )}
              </article>
            ))}
            <Link
              href="/features"
              className={`${styles.card} ${styles.cardLink}`}
            >
              <h3 className={styles.cardTitle}>See the full feature tour</h3>
              <p className={styles.cardText}>
                Everything Binx does, grouped by the part of the agency it
                serves.
              </p>
              <span className={styles.cardLinkArrow}>
                Explore features <ArrowRight aria-hidden="true" />
              </span>
            </Link>
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <span className={styles.eyebrow}>One workspace</span>
            <h2 className={styles.h2}>
              Everything the agency runs on, together.
            </h2>
            <p className={styles.lead}>
              No more stitching a CRM to a proposal tool to a task board to a
              folder of spreadsheets. It&apos;s all here, and it all talks to
              itself.
            </p>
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

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.split}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>Client portal</span>
              <h2 className={styles.h3}>
                Give clients a window, not your inbox.
              </h2>
              <p className={styles.cardText}>
                Every client gets a branded portal with exactly what they should
                see: project progress, shared files, proposals to sign and
                invoices to pay. Nothing they shouldn&apos;t.
              </p>
              <ul className={styles.splitList}>
                <li>Live project status and shared files</li>
                <li>Proposals they can review and sign</li>
                <li>Invoices with pay-from-portal</li>
                <li>Threaded messages that keep context</li>
                <li>View as client, to check it from their side first</li>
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

          <div className={`${styles.split} ${styles.splitAlt}`}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>Lead portals</span>
              <h2 className={styles.h3}>One signature, and they&apos;re a client.</h2>
              <p className={styles.cardText}>
                Send a lead their own branded portal: your welcome note, their
                proposal and a thread for questions. They sign with a binding
                e-signature, and {SITE.name} does the onboarding: the client
                record, their portal invite, the deposit invoice, then the
                project and kickoff.
              </p>
              <ul className={styles.splitList}>
                <li>Questions answered before they sign</li>
                <li>Deposit invoiced the moment they do</li>
                <li>
                  <Link href="/client-onboarding">How onboarding works →</Link>
                </li>
              </ul>
            </div>
            <div className={styles.splitMedia}>
              <Image
                src="/marketing/lead-portal.webp"
                alt="A lead portal: the agency's welcome note, a proposal to review and sign, and a question the agency has answered."
                width={1600}
                height={1138}
                sizes="(min-width: 900px) 32rem, 100vw"
              />
            </div>
          </div>

          <div className={styles.split}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>Visual canvas</span>
              <h2 className={styles.h3}>Plan the project the way you think.</h2>
              <p className={styles.cardText}>
                Every project gets a visual canvas the team and client build
                together, live. Drag notes, to-do lists, links, columns, boards
                and files in from the card rail, and connect them with lines.
                To-do rows are your real tasks, so the canvas and the Kanban
                never disagree.
              </p>
              <ul className={styles.splitList}>
                <li>Columns, boards inside boards, links, files and lines</li>
                <li>To-do lists synced with the project&apos;s tasks</li>
                <li>
                  <Link href="/visual-canvas">Tour the canvas →</Link>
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
              <span className={styles.eyebrow}>Client approvals</span>
              <h2 className={styles.h3}>Client sign-off, made seamless.</h2>
              <p className={styles.cardText}>
                Send a card, or a whole column of options, for review. A guided
                review bar walks the client through everything waiting on them
                in their portal. They approve or request changes with a note,
                and each decision is pinned to the exact version they saw.
              </p>
              <ul className={styles.splitList}>
                <li>Review one card or a whole column at once</li>
                <li>Version history behind every approval</li>
                <li>
                  <Link href="/client-approvals">How approvals work →</Link>
                </li>
              </ul>
            </div>
            <div className={styles.splitMedia}>
              <Image
                src="/marketing/approvals.webp"
                alt="A client reviewing a column of logo directions in their portal, with Approve all and Request changes."
                width={1600}
                height={1138}
                sizes="(min-width: 900px) 32rem, 100vw"
              />
            </div>
          </div>

          <div className={styles.split}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>Dashboard</span>
              <h2 className={styles.h3}>
                Start the day on a screen you designed.
              </h2>
              <p className={styles.cardText}>
                Drag widgets into the order you want, hide the ones you
                don&apos;t, and keep your own tasks and quick actions a click
                away. Each teammate&apos;s layout is their own, and the
                Timeline tab keeps the whole team in the loop.
              </p>
              <ul className={styles.splitList}>
                <li>Drag-and-drop, hideable widgets</li>
                <li>My tasks and quick actions at a glance</li>
                <li>Saved per person, not per agency</li>
                <li>A team timeline for updates, comments and announcements</li>
              </ul>
            </div>
            <div className={styles.splitMedia}>
              <Image
                src="/marketing/dashboard.webp"
                alt="The Binx staff dashboard: a welcome greeting, an AI briefing, key numbers and recent activity."
                width={1600}
                height={1138}
                sizes="(min-width: 900px) 32rem, 100vw"
              />
            </div>
          </div>

          <div className={`${styles.split} ${styles.splitAlt}`}>
            <div className={styles.splitBody}>
              <span className={styles.eyebrow}>Invoicing</span>
              <h2 className={styles.h3}>Bill without leaving the workspace.</h2>
              <p className={styles.cardText}>
                Your numbering, your terms, your currency. Pick the client and
                their details fill themselves in, then send and watch payments
                land, with reminders you can draft in a click.
              </p>
              <ul className={styles.splitList}>
                <li>Recipient details auto-filled from the client</li>
                <li>Partial payments and overdue tracking</li>
                <li>Clients pay from the portal, into your own Stripe account</li>
              </ul>
            </div>
            <div className={styles.splitMedia}>
              <Image
                src="/marketing/invoicing.webp"
                alt="Creating an invoice in Binx: the client and project picked, line items with live totals, notes and payment instructions."
                width={1600}
                height={1138}
                sizes="(min-width: 900px) 32rem, 100vw"
              />
            </div>
          </div>
        </div>
      </section>

      <MarketingCta />
    </>
  );
};

export default HomePage;
