/**
 * templates.ts - the free studio templates at /templates. Each one is shown
 * in full on its page, to copy or download with no email asked for.
 *
 * They're starting points, not legal advice, and the pages say so.
 *
 * @module apps/binx-web/src/lib/templates.ts
 */
export const TEMPLATES_PATH = "/templates";

export interface TemplateSection {
  heading: string;
  text?: string;
  /** Blank lines to fill in, as "Label: ____". */
  fields?: readonly string[];
  items?: readonly string[];
}

export interface StudioTemplate {
  slug: string;
  name: string;
  /** Page title, 46 characters or fewer: " · Binx Portal" is added. */
  title: string;
  metaDescription: string;
  heading: string;
  intro: string;
  sections: readonly TemplateSection[];
  tips: readonly { title: string; text: string }[];
  /** How the same job works in Binx, with somewhere to read more. */
  inBinx: { text: string; href: string; label: string };
}

export const TEMPLATES: readonly StudioTemplate[] = [
  {
    slug: "design-approval-form",
    name: "Design approval form",
    title: "Free design approval form for studios",
    metaDescription:
      "A client sign-off form for design work: what's being approved, which version, what happens next. Copy it or download it for Word. No email needed.",
    heading: "A design approval form clients will actually fill in.",
    intro:
      "One page that settles which version was approved, by whom, and what a later change means. Send it with the final files, before anything goes to print or build.",
    sections: [
      {
        heading: "Project",
        fields: ["Client", "Project", "Studio", "Date sent", "Please reply by"],
      },
      {
        heading: "What you're approving",
        text: "List each piece with its version, so there's no doubt later.",
        fields: ["Item 1 and version", "Item 2 and version", "Item 3 and version"],
      },
      {
        heading: "Please check",
        items: [
          "Names, spelling, dates, prices and contact details are right",
          "The size, format and colours match where it will be used",
          "Any photos, fonts or wording you supplied are yours to use",
          "Everyone who needs to agree on your side has seen it",
        ],
      },
      {
        heading: "Your decision",
        items: ["Approved as shown", "Approved once the changes below are made", "Not approved: please see the notes below"],
        fields: ["Changes or notes"],
      },
      {
        heading: "What approval means",
        text: "Once approved, we'll prepare final files from the versions listed above. Changes asked for after approval are new work, and we'll agree the cost and timing with you before starting.",
      },
      { heading: "Signed", fields: ["Name", "Role", "Signature", "Date"] },
    ],
    tips: [
      {
        title: "Name the version, not just the file",
        text: "“Logo” isn't enough. “Logo, direction B, version 3” can't be argued with in two months' time.",
      },
      {
        title: "Ask one person to sign",
        text: "Let the client gather opinions their way, but agree at the start whose yes counts.",
      },
      {
        title: "Give a date",
        text: "A reply-by date tied to the launch gets an answer sooner than “when you have a moment”.",
      },
    ],
    inBinx: {
      text: "In Binx, you send the design itself. Your client clicks Approve or Request changes from a link, and the answer stays pinned to the version they saw. No form to chase.",
      href: "/client-approvals",
      label: "How client approvals work",
    },
  },
  {
    slug: "revision-policy",
    name: "Revision policy",
    title: "Free revision policy for design studios",
    metaDescription:
      "Plain wording for how many revision rounds are included, what counts as one, and what extra rounds cost. Copy it into your proposal or contract.",
    heading: "A revision policy that keeps rounds from running on.",
    intro:
      "Clear, friendly wording to put in your proposal. It says how many rounds are included, what a round is, and what happens after that.",
    sections: [
      {
        heading: "What's included",
        text: "This project includes [two] rounds of revisions at each stage: concept, design and final artwork. Rounds that aren't used don't carry over to the next stage.",
      },
      {
        heading: "What counts as a round",
        text: "A round is one set of feedback, sent together, and one updated version from us in reply. Please gather comments from everyone on your side first and send them as a single list.",
      },
      {
        heading: "What isn't a revision",
        items: [
          "A new direction after one has been approved",
          "Changes to the brief, audience or content once design has started",
          "Extra sizes, formats or pages that weren't in the proposal",
          "Our own mistakes, which we always fix free of charge",
        ],
      },
      {
        heading: "Extra rounds",
        text: "Further rounds are [$___] each, or our hourly rate of [$___]. We'll tell you before starting any work that would be charged, and wait for your go-ahead.",
      },
      {
        heading: "Timing",
        text: "We'll send each updated version within [three] working days of receiving your feedback. If we don't hear from you for [ten] working days, we may need to reschedule the remaining work.",
      },
      {
        heading: "Approval",
        text: "When you approve a stage in writing, we move to the next one. Going back to an approved stage is new work, and we'll quote for it.",
      },
    ],
    tips: [
      {
        title: "Say it before you need it",
        text: "Put this in the proposal and mention it at kickoff. It feels fair on day one and awkward in round five.",
      },
      {
        title: "Count out loud",
        text: "Write “this is round one of two” on each version you send. Most clients then manage it themselves.",
      },
      {
        title: "Be generous about small things",
        text: "A typo isn't a round. Saying so makes the rest of the policy easier to hold to.",
      },
    ],
    inBinx: {
      text: "In Binx, each request for approval is a numbered version, with the client's notes kept beside it. The history shows how many rounds there have been, so nobody has to count.",
      href: "/client-approvals",
      label: "See version history on approvals",
    },
  },
  {
    slug: "creative-brief",
    name: "Creative brief",
    title: "Free creative brief for branding projects",
    metaDescription:
      "A short creative brief for branding and design projects, with the questions that prevent rework. Copy it or download it for Word. No email needed.",
    heading: "A creative brief short enough to finish.",
    intro:
      "The questions that change the work, and none that don't. Fill it in with your client on a call, then ask them to agree it before you design anything.",
    sections: [
      { heading: "The basics", fields: ["Client", "Project", "Main contact", "Who gives final approval", "Launch date, and why then"] },
      {
        heading: "The job",
        fields: [
          "What's changing in the business that makes this needed now?",
          "What should be different once it's done?",
          "How will you know it worked?",
        ],
      },
      {
        heading: "The audience",
        fields: [
          "Who matters most, in one sentence?",
          "What do they think of you today?",
          "What do you want them to think?",
          "Who else are they choosing between?",
        ],
      },
      {
        heading: "The look",
        fields: ["Three words it should feel like", "Three it must not", "Work you admire, and what you like about it", "What has to stay"],
      },
      {
        heading: "What we'll make",
        text: "List every item, with sizes and formats. If it isn't here, it isn't in the price.",
        fields: ["Item 1", "Item 2", "Item 3"],
      },
      { heading: "Limits", fields: ["Budget", "Legal, print or technical rules", "Who else needs to see it, and when"] },
      { heading: "Agreed by", fields: ["Client name and date", "Studio name and date"] },
    ],
    tips: [
      {
        title: "Fill it in together",
        text: "A brief sent as homework comes back half empty. Half an hour on a call gets better answers.",
      },
      {
        title: "Ask who says yes",
        text: "Finding out in week six that the founder's partner decides is the most expensive surprise in design.",
      },
      {
        title: "Get it approved",
        text: "Treat the brief as the first thing the client signs off. It's what you'll both point to later.",
      },
    ],
    inBinx: {
      text: "In Binx, the brief can live on the project's canvas beside the moodboard and the designs. Send it for approval like any other card, and it's on record before work starts.",
      href: "/visual-canvas",
      label: "Tour the project canvas",
    },
  },
];

export const findTemplate = (slug: string) => TEMPLATES.find((template) => template.slug === slug);
