/**
 * comparisons.ts - the copy behind the approval-tool comparison pages
 * (/alternatives/approval-studio, /filestage, /manyrequests).
 *
 * Every claim about another product comes from its own pricing page on the
 * date in `checked`. "Not listed" means just that: the page doesn't mention
 * it. Re-read the source before changing a row, and update `checked`.
 *
 * @module apps/binx-web/src/lib/comparisons.ts
 */
export interface Comparison {
  slug: string;
  product: string;
  title: string;
  metaDescription: string;
  heading: string;
  intro: string;
  source: string;
  checked: string;
  rows: readonly { label: string; binx: string; them: string }[];
  chooseThem: readonly string[];
  chooseBinx: readonly string[];
  faq: readonly { q: string; a: string }[];
}

const CHECKED = "December 22, 2026";
const NOT_LISTED = "Not listed";
const BINX = {
  guest: { label: "Clients answer from a link, no account", binx: "Yes" },
  versions: { label: "Each approval tied to a version", binx: "Yes" },
  markup: { label: "Drawing on the artwork", binx: "No: comments sit on the card or a pin beside it" },
  portal: { label: "Branded client portal", binx: "Yes, with projects, files, messages and invoices" },
  proposals: { label: "Proposals with e-signature", binx: "Yes, on every plan" },
  invoices: { label: "Client invoices paid online", binx: "Yes, into your own Stripe account" },
  free: { label: "Free plan", binx: "Yes: 3 clients and 3 active projects" },
} as const;

const FREE_FAQ = {
  q: "Can we try it without signing up?",
  a: "Yes. The live demo lets you approve a design and sign a proposal as the client, then see the studio's side. After that, the Free plan needs no card and has no time limit.",
};

export const COMPARISONS = {
  "approval-studio": {
    slug: "approval-studio",
    product: "Approval Studio",
    title: "Approval Studio alternative for studios",
    metaDescription:
      "Approval Studio is built for proofing artwork. Binx covers sign-off plus the client portal, proposals and invoices around it. See which fits your studio.",
    heading: "An Approval Studio alternative that covers the whole client job.",
    intro:
      "Approval Studio is a dedicated proofing tool, and a capable one. Binx is for small studios that want sign-off in the same place as the client's project, proposal and invoices.",
    source: "https://approval.studio/pricing/",
    checked: CHECKED,
    rows: [
      { ...BINX.guest, them: "Yes" },
      { ...BINX.markup, them: "Yes, with annotation tools" },
      { ...BINX.portal, them: NOT_LISTED },
      { ...BINX.proposals, them: NOT_LISTED },
      { ...BINX.invoices, them: NOT_LISTED },
      { ...BINX.free, them: "No: a 14-day trial" },
    ],
    chooseThem: [
      "Reviewers need to mark up artwork in detail, such as packaging or print proofs",
      "Proposals, invoicing and client files already have a home you like",
      "Proofing is the one part of the job you want to improve",
    ],
    chooseBinx: [
      "You want one place for the project, the approval, the proposal and the invoice",
      "You show a few options and need a clear decision on each",
      "You want to start free with a real client",
    ],
    faq: [
      {
        q: "Can clients draw on the design in Binx?",
        a: "No. They approve or ask for changes with a note, and in the portal they can comment on a card or drop a comment pin on the board. If your reviewers need detailed markup, a proofing tool will suit them better.",
      },
      {
        q: "What can be sent for approval?",
        a: "Images, notes, links and files on the project's canvas, one at a time or as a whole column of options.",
      },
      FREE_FAQ,
    ],
  },
  filestage: {
    slug: "filestage",
    product: "Filestage",
    title: "Filestage alternative for small studios",
    metaDescription:
      "Filestage is a review platform for teams with lots of files. Binx suits small studios that want approvals, a client portal, proposals and invoices together.",
    heading: "A Filestage alternative sized for a small studio.",
    intro:
      "Filestage is made for reviewing a lot of content, with reviewer groups and markup on video, images and documents. Binx is for studios of two to ten who want a clear yes and the rest of the client job beside it.",
    source: "https://filestage.io/pricing/",
    checked: CHECKED,
    rows: [
      { ...BINX.guest, them: "Yes" },
      { ...BINX.markup, them: "Yes, on video, images and documents" },
      { ...BINX.portal, them: NOT_LISTED },
      { label: BINX.proposals.label, binx: BINX.proposals.binx, them: "Proposals not listed. Signed approvals on Enterprise" },
      { ...BINX.invoices, them: NOT_LISTED },
      { ...BINX.free, them: "Yes: 1 active project" },
    ],
    chooseThem: [
      "You review video, or need markup on the file itself",
      "Several groups have to approve in turn",
      "You work under rules that call for verified approvals",
    ],
    chooseBinx: [
      "One client decides, and you need their answer on record",
      "You also want the proposal, portal and invoice in the same place",
      "You're a small team that wants something simple to run",
    ],
    faq: [
      {
        q: "Does Binx do video review?",
        a: "Not with timecoded comments. You can put a video file or a link on the canvas and ask for approval, but frame-by-frame feedback is a job for a video review tool.",
      },
      {
        q: "Can we set up several approval stages?",
        a: "Not as an automatic chain. You send work for review when it's ready, and send it again as a new version after changes. Each answer is kept against its version.",
      },
      FREE_FAQ,
    ],
  },
  manyrequests: {
    slug: "manyrequests",
    product: "ManyRequests",
    title: "ManyRequests alternative for project studios",
    metaDescription:
      "ManyRequests is built around client requests. Binx is built around projects, sign-off and signed proposals. Compare the two for a small design studio.",
    heading: "A ManyRequests alternative for project-based studios.",
    intro:
      "ManyRequests is built for agencies that take a steady flow of requests. Binx suits studios that win a project with a proposal, present options and need a decision on each.",
    source: "https://www.manyrequests.com/pricing",
    checked: CHECKED,
    rows: [
      { ...BINX.portal, them: "Yes, white-labelled" },
      { ...BINX.proposals, them: NOT_LISTED },
      { label: "Design proofing", binx: "Approve or request changes, with versions", them: "Yes, for design and video" },
      { ...BINX.invoices, them: "Yes, with Stripe" },
      { label: "Fee on client payments", binx: "None on paid plans, 1.25% on Free", them: "None" },
      { label: "Request forms and queues", binx: "No", them: "Yes" },
      { ...BINX.free, them: "No: a 14-day trial" },
    ],
    chooseThem: [
      "You sell design as a subscription, with clients sending requests all month",
      "You need intake forms with rules, and automatic assignment",
      "You want your own domain and full control of the portal's styling",
    ],
    chooseBinx: [
      "Work starts with a proposal the client signs",
      "You present directions on a visual board and want a decision on each",
      "You have a few clients and want to start on a free plan",
    ],
    faq: [
      {
        q: "Does Binx handle ongoing requests?",
        a: "There's no request form or queue. Clients can message you in the portal and you add the work as tasks, which suits a few projects better than a busy request desk.",
      },
      {
        q: "Does Binx support retainers?",
        a: "Yes. You can put monthly items on a proposal and set up recurring invoices, which are created on their date as drafts or sent straight to the client.",
      },
      FREE_FAQ,
    ],
  },
} as const satisfies Record<string, Comparison>;
