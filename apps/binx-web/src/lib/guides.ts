/**
 * guides.ts — the content behind /how-it-works and /how-it-works/[guide]: one
 * guide per stage of working with a client, in the order it happens. Steps
 * name the app's real menus and buttons, so update them when those change.
 *
 * @module apps/binx-web/src/lib/guides.ts
 */
import { PLATFORM_FEE_LABEL } from "@/lib/payment-fees";

interface Guide {
  slug: string;
  /** Short name, used in the stage list, breadcrumbs and prev/next links. */
  name: string;
  seoTitle: string;
  metaDescription: string;
  heading: string;
  summary: string;
  steps: readonly { title: string; text: string }[];
  clientView: string;
  image: { src: string; alt: string };
  related: { href: string; label: string };
}

export const HOW_IT_WORKS_PATH = "/how-it-works";

export const GUIDES: readonly Guide[] = [
  {
    slug: "set-up-your-agency",
    name: "Set up your agency",
    seoTitle: "How to set up your agency workspace",
    metaDescription:
      "Create your workspace, add the services you sell, invite your team and import existing records. A step-by-step guide to getting started with Binx.",
    heading: "Set up your agency",
    summary: "Create a workspace and put in what you sell and who does the work.",
    steps: [
      {
        title: "Create your account",
        text: "Sign up, confirm your email address, then name your agency and choose Create agency. The Free plan needs no card.",
      },
      {
        title: "Add your services",
        text: "Go to Settings → Services and choose Add service for each thing you sell. You can then pick them into proposals and invoices with the price filled in.",
      },
      {
        title: "Invite your team",
        text: "Open Manage → Team and invite the people you work with. Client contacts don't count toward your team limit.",
      },
      {
        title: "Bring your records across",
        text: "Manage → Import & export takes spreadsheets of the clients, leads and other records you already have.",
      },
      {
        title: "Follow the setup list",
        text: "The Get set up list on your dashboard points to the next things to do, such as adding your first client and starting a project.",
      },
    ],
    clientView: "Nothing yet. Clients only see your workspace once you invite them or send them something.",
    image: {
      src: "/marketing/dashboard.webp",
      alt: "The agency dashboard with a daily briefing and totals for projects, invoices, clients and tasks.",
    },
    related: { href: "/features", label: "See every feature" },
  },
  {
    slug: "win-new-clients",
    name: "Win new clients",
    seoTitle: "How to track and win new agency leads",
    metaDescription:
      "Add or find leads, let AI help you judge them, and give a prospect their own branded portal with a place to ask questions. A step-by-step guide.",
    heading: "Win new clients",
    summary: "Keep prospects in one pipeline and give the serious ones their own page.",
    steps: [
      {
        title: "Add a lead",
        text: "Open Leads and choose New lead, or use Find leads to have AI suggest companies that match the industry and location you describe.",
      },
      {
        title: "Work the pipeline",
        text: "Set each lead's status, add notes and record its estimated value. The AI analysis on a lead helps you decide where to spend time.",
      },
      {
        title: "Turn on a lead portal",
        text: "On the lead's page choose Turn on lead portal, add a welcome note and send them the private link. Lead portals are on Starter and above.",
      },
      {
        title: "Answer questions",
        text: "The lead asks in the portal, your team is notified, and your reply reaches them by email.",
      },
    ],
    clientView: "A page with your name on it, your welcome note, their proposal and a thread for questions. No account needed.",
    image: {
      src: "/marketing/lead-portal.webp",
      alt: "A lead portal with the agency's welcome note, a proposal to review and an answered question.",
    },
    related: { href: "/client-onboarding", label: "More on lead portals" },
  },
  {
    slug: "send-a-proposal",
    name: "Send a proposal",
    seoTitle: "How to send a proposal for e-signature",
    metaDescription:
      "Build a proposal from your services, add a deposit, send it and get it signed electronically. A step-by-step guide to proposals in Binx Portal.",
    heading: "Send a proposal and get it signed",
    summary: "Price the work, send it, and keep a signed record.",
    steps: [
      {
        title: "Start the proposal",
        text: "Choose Manage → Proposals → New proposal, or start from a lead or client page, or from a template you saved.",
      },
      {
        title: "Add the lines",
        text: "Pick your services or choose Add line. Each line can be one-time or monthly, and you can attach documents such as a statement of work.",
      },
      {
        title: "Set the terms",
        text: "Optionally ask for a deposit as a percentage, require your countersignature, or ask the recipient for an emailed code before it opens.",
      },
      {
        title: "Send it",
        text: "Choose Send proposal. Sending freezes that version, and you can see when it has been opened.",
      },
      {
        title: "Get the signature",
        text: "The recipient agrees to sign electronically and signs. If you required a countersignature, add yours, and everyone gets the signed PDF by email.",
      },
    ],
    clientView: "The full proposal with its prices and documents, a consent box and a Sign proposal button. They can also decline.",
    image: {
      src: "/marketing/proposal-sign.webp",
      alt: "A client signing a proposal in their portal, with line items, a document and a consent checkbox.",
    },
    related: { href: "/proposal-software", label: "More on proposals and e-signatures" },
  },
  {
    slug: "onboard-a-client",
    name: "Onboard a client",
    seoTitle: "How to onboard a new agency client",
    metaDescription:
      "What happens after a client signs, how to add clients yourself, and how to invite their contacts into a client portal. A step-by-step guide.",
    heading: "Onboard a client",
    summary: "Turn a yes into a client with a portal, a deposit invoice and a project.",
    steps: [
      {
        title: "Let the signature do it",
        text: "When a lead signs, they become a client, the signer is invited to the client portal and any deposit invoice is issued. You can also convert a lead yourself with Convert to client.",
      },
      {
        title: "Or add a client yourself",
        text: "Already working together? Add them from the Clients page, or import a spreadsheet.",
      },
      {
        title: "Invite their contacts",
        text: "On the client's page, invite each person who should have portal access.",
      },
      {
        title: "Check it from their side",
        text: "Choose View as client to open their portal as one of their contacts sees it, at desktop, tablet or phone size. Nothing you do there reaches the client.",
      },
      {
        title: "Collect what you need",
        text: "On the client's Access tab, list the social, ad, website or hosting accounts you need. They get steps to add your team without sharing a password. They can send photos, videos and documents from any project in their portal.",
      },
      {
        title: "Start the work",
        text: "A proposal can start a project on acceptance and send a kickoff questionnaire. With a deposit, the project waits until it is paid.",
      },
    ],
    clientView: "Their own portal: projects, your team, messages, meetings, proposals and invoices, with a short tour the first time.",
    image: {
      src: "/marketing/portal.webp",
      alt: "A client's portal view of a project with a progress bar, task counts and timeline.",
    },
    related: { href: "/client-onboarding", label: "More on client onboarding" },
  },
  {
    slug: "run-a-project",
    name: "Run a project",
    seoTitle: "How to run a project and get approvals",
    metaDescription:
      "Set up a project, plan it on a visual canvas and collect client approvals in their portal. A step-by-step guide to running work in Binx Portal.",
    heading: "Run a project and get sign-off",
    summary: "Plan the work, share it, and record what the client approved.",
    steps: [
      {
        title: "Create the project",
        text: "Choose New project and go through five short steps: details, task tags, roles, team and review.",
      },
      {
        title: "Lay it out on the canvas",
        text: "Add notes, images, links, files and to-do cards to the project's board. To-do cards are real tasks your team can be assigned.",
      },
      {
        title: "Ask for approval",
        text: "Choose Request approval on a card, or send a whole column of options for review at once. Clients answer in their portal, or choose Share link to send a page that needs no account.",
      },
      {
        title: "Act on the answer",
        text: "You're notified when the client decides. If they request changes, update the card and ask again. Each approval stays tied to the version they saw.",
      },
    ],
    clientView: "A review bar that walks them through what's waiting, with Approve and Request changes on each card.",
    image: {
      src: "/marketing/approvals.webp",
      alt: "A client reviewing a column of logo directions in their portal, with approve and request changes buttons.",
    },
    related: { href: "/client-approvals", label: "More on client approvals" },
  },
  {
    slug: "get-paid",
    name: "Get paid",
    seoTitle: "How to invoice clients and get paid",
    metaDescription:
      "Connect Stripe, issue invoices, take payment online or record it by hand, and set up recurring billing. A step-by-step guide to getting paid.",
    heading: "Invoice and get paid",
    summary: "Bill the work, take payment and keep track of what's outstanding.",
    steps: [
      {
        title: "Connect Stripe",
        text: `In Settings → Invoicing, connect your agency's Stripe account to take payments online. Stripe charges its processing fee, and Binx keeps ${PLATFORM_FEE_LABEL} on the Free plan only.`,
      },
      {
        title: "Create an invoice",
        text: "Choose Manage → Invoices → New invoice, pick the client and add lines, tax or a discount. It stays a draft until you're ready.",
      },
      {
        title: "Issue it",
        text: "Choose Issue invoice. The client can then see it in their portal and, with Stripe connected, pay it online.",
      },
      {
        title: "Record other payments",
        text: "Paid by bank transfer, check or cash? Choose Record payment. There is no Binx fee on these.",
      },
      {
        title: "Automate the retainers",
        text: "Under Recurring invoices, create a weekly or monthly schedule for repeat work.",
      },
    ],
    clientView: "Their invoices with what's due, and a way to pay online if you've connected Stripe.",
    image: {
      src: "/marketing/invoicing.webp",
      alt: "The new invoice form with a client, project, dates and line items.",
    },
    related: { href: "/pricing", label: "See plans and fees" },
  },
];
