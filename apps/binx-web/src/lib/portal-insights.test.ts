import { describe, expect, it } from "vitest";

import type { PortalAccessItem } from "@/lib/client-access-client";
import type { Conversation, PortalInvoice, PortalMeeting, PortalProject, PortalProposal } from "@/lib/portal";
import {
  buildAttentionItems,
  buildBadges,
  buildChecklist,
  buildPortalSummary,
  daysUntil,
  dueLabel,
  firstName,
  greetingFor,
  initials,
  kickoffInviteKey,
  kickoffQuestionSummary,
  parseHomeView,
  PORTAL_STEP_IDS,
} from "@/lib/portal-insights";

// Noon local time, so date-only math never straddles midnight.
const NOW = new Date(2026, 8, 25, 12, 0, 0);

function invoice(overrides: Partial<PortalInvoice> = {}): PortalInvoice {
  return {
    id: "inv-1",
    agency_id: "a",
    client_id: "c",
    client_name: "Fjord & Field",
    number: "INV-0001",
    status: "sent",
    display_status: "sent",
    currency: "USD",
    issue_date: "2026-09-01",
    due_date: "2026-09-30",
    subtotal_cents: 10000,
    discount_cents: 0,
    tax_cents: 0,
    total_cents: 10000,
    amount_paid_cents: 0,
    amount_due_cents: 10000,
    project_id: null,
    project_name: null,
    created_at: "2026-09-01T00:00:00Z",
    ...overrides,
  };
}

function proposal(overrides: Partial<PortalProposal> = {}): PortalProposal {
  return {
    id: "prop-1",
    agency_id: "a",
    client_id: "c",
    client_name: "Fjord & Field",
    lead_id: null,
    lead_name: null,
    title: "Website refresh",
    status: "sent",
    display_status: "sent",
    currency: "USD",
    subtotal_cents: 500000,
    tax_cents: 0,
    total_cents: 500000,
    monthly_subtotal_cents: 0,
    monthly_tax_cents: 0,
    monthly_total_cents: 0,
    recipient_email: null,
    recipient_name: null,
    sent_at: "2026-09-20T00:00:00Z",
    valid_until: null,
    created_at: "2026-09-20T00:00:00Z",
    ...overrides,
  };
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: "conv-1",
    agency_id: "a",
    client_id: "c",
    client_name: "Fjord & Field",
    kind: "client",
    title: "Northlight × Fjord",
    created_at: "2026-09-01T00:00:00Z",
    is_muted: false,
    last_message_at: "2026-09-24T00:00:00Z",
    last_message_preview: "Mockups attached",
    participant_count: 3,
    participant_names: ["Morgan"],
    project_id: null,
    project_name: null,
    unread_count: 0,
    ...overrides,
  } as Conversation;
}

function meeting(overrides: Partial<PortalMeeting> = {}): PortalMeeting {
  return {
    id: "meet-1",
    agency_id: "a",
    client_id: "c",
    client_name: "Fjord & Field",
    title: "Kickoff",
    status: "scheduled",
    starts_at: new Date(2026, 8, 26, 10).toISOString(),
    ends_at: new Date(2026, 8, 26, 11).toISOString(),
    location: "Zoom",
    notes: null,
    project_id: null,
    project_name: null,
    created_at: "2026-09-01T00:00:00Z",
    created_by_kind: "staff",
    created_by_name: "Morgan",
    cancelled_at: null,
    cancelled_by_kind: null,
    cancelled_by_name: null,
    ...overrides,
  };
}

const project = { id: "p1", name: "Brand refresh", status: "active" } as PortalProject;

describe("dueLabel", () => {
  it("describes upcoming, imminent and overdue dates", () => {
    expect(dueLabel("2026-09-25", NOW)).toEqual({ label: "Due today", tone: "soon" });
    expect(dueLabel("2026-09-26", NOW)).toEqual({ label: "Due tomorrow", tone: "soon" });
    expect(dueLabel("2026-09-30", NOW)).toEqual({ label: "Due in 5 days", tone: "soon" });
    expect(dueLabel("2026-09-23", NOW)).toEqual({ label: "2 days overdue", tone: "overdue" });
    expect(dueLabel("2026-09-24", NOW)?.label).toBe("1 day overdue");
    expect(dueLabel("2026-12-01", NOW)?.tone).toBe("later");
  });

  it("is quiet for finished work and absent without a date", () => {
    expect(dueLabel("2026-09-01", NOW, { done: true })?.tone).toBe("done");
    expect(dueLabel(null, NOW)).toBeNull();
  });

  it("counts whole calendar days", () => {
    expect(daysUntil("2026-10-05", NOW)).toBe(10);
  });
});

describe("names and greetings", () => {
  it("greets by time of day", () => {
    expect(greetingFor(8)).toBe("Good morning");
    expect(greetingFor(14)).toBe("Good afternoon");
    expect(greetingFor(21)).toBe("Good evening");
    expect(greetingFor(2)).toBe("Good evening");
  });

  it("derives first names and initials", () => {
    expect(firstName("Priya  Nair")).toBe("Priya");
    expect(initials("Priya Nair")).toBe("PN");
    expect(initials("Cher")).toBe("CH");
    expect(initials(" ")).toBe("?");
  });
});

describe("buildAttentionItems", () => {
  it("puts overdue invoices first and skips anything settled", () => {
    const items = buildAttentionItems({
      proposals: [proposal(), proposal({ id: "prop-2", display_status: "signed" })],
      invoices: [
        invoice({ id: "due-soon" }),
        invoice({ id: "late", number: "INV-0002", display_status: "overdue", due_date: "2026-09-20" }),
        invoice({ id: "paid", display_status: "paid", amount_due_cents: 0 }),
      ],
      conversations: [conversation({ unread_count: 2 }), conversation({ id: "quiet" })],
      meetings: [meeting(), meeting({ id: "far", starts_at: new Date(2026, 9, 20).toISOString() })],
      now: NOW,
    });

    expect(items.map((item) => item.id)).toEqual([
      "invoice-late",
      "invoice-due-soon",
      "proposal-prop-1",
      "message-conv-1",
      "meeting-meet-1",
    ]);
    expect(items[0]).toMatchObject({ tone: "danger", title: "Invoice INV-0002 is overdue" });
    expect(items[0].detail).toContain("5 days overdue");
    expect(items[3].title).toBe("2 new messages in Northlight × Fjord");
    expect(items[4]).toMatchObject({ at: meeting().starts_at, detail: "Zoom" });
  });

  it("is empty when nothing needs the client", () => {
    expect(
      buildAttentionItems({ proposals: [], invoices: [], conversations: [conversation()], meetings: [], now: NOW }),
    ).toEqual([]);
  });
});

describe("buildChecklist", () => {
  const base = {
    projects: [] as PortalProject[],
    proposals: [] as PortalProposal[],
    invoices: [] as PortalInvoice[],
    meetings: [] as PortalMeeting[],
    selfBookingEnabled: false,
    agencyName: "Northlight",
  };

  it("only lists the steps that apply", () => {
    expect(buildChecklist(base).map((step) => step.id)).toEqual(["tour", "messages"]);
    expect(
      buildChecklist({
        ...base,
        projects: [project],
        proposals: [proposal()],
        invoices: [invoice()],
        selfBookingEnabled: true,
      }).map((step) => step.id),
    ).toEqual(["tour", "projects", "proposal", "messages", "meeting", "invoices"]);
  });

  it("completes steps from real data, and tags the rest for click-through", () => {
    const steps = buildChecklist({
      ...base,
      projects: [project],
      proposals: [proposal({ display_status: "signed" })],
      invoices: [invoice({ display_status: "paid", amount_due_cents: 0 })],
      meetings: [meeting()],
    });
    const byId = Object.fromEntries(steps.map((step) => [step.id, step]));

    expect(byId.proposal.done).toBe(true);
    expect(byId.meeting.done).toBe(true);
    expect(byId.invoices.done).toBe(true);
    expect(byId.projects).toMatchObject({
      done: false,
      action: { type: "link", href: "/portal/projects", markId: PORTAL_STEP_IDS.projects },
    });
    expect(byId.tour.action).toEqual({ type: "tour" });
    expect(byId.messages.title).toBe("Say hello to Northlight");
  });

  it("links a pending proposal straight to its page", () => {
    const [, , step] = buildChecklist({ ...base, projects: [project], proposals: [proposal()] });
    expect(step.action).toEqual({ type: "link", href: "/portal/proposals/prop-1" });
  });
});

describe("buildBadges", () => {
  it("counts what's unread, unpaid, undecided and upcoming", () => {
    expect(
      buildBadges({
        conversations: [conversation({ unread_count: 2 }), conversation({ unread_count: 1 })],
        invoices: [invoice(), invoice({ display_status: "overdue" }), invoice({ display_status: "paid" })],
        proposals: [proposal(), proposal({ display_status: "viewed" }), proposal({ display_status: "declined" })],
        meetings: [meeting(), meeting({ status: "cancelled" }), meeting({ starts_at: "2026-01-01T00:00:00Z" })],
        now: NOW,
      }),
    ).toEqual({ messages: 3, invoices: 2, invoicesOverdue: true, proposals: 2, meetings: 1, access: null });
  });
});

describe("account access", () => {
  const account = (name: string, status: PortalAccessItem["status"]) => ({ name, account: null, status }) as PortalAccessItem;
  const empty = { proposals: [], invoices: [], conversations: [], meetings: [], now: NOW };

  it("is one line per kind of job, whatever the number of accounts", () => {
    const items = buildAttentionItems({
      ...empty,
      access: [account("Google Ads", "requested"), account("WordPress", "requested"), account("Shopify", "removing"), account("TikTok", "confirmed")],
    });
    expect(items.map((item) => item.title)).toEqual(["Share access to 2 accounts", "Remove access to Shopify"]);
  });

  it("only gets a badge once the agency has asked for something", () => {
    expect(buildBadges({ ...empty, access: [] }).access).toBeNull();
    expect(buildBadges({ ...empty, access: [account("TikTok", "confirmed")] }).access).toBe(0);
    expect(buildBadges({ ...empty, access: [account("TikTok", "requested")] }).access).toBe(1);
  });
});

describe("kickoffs", () => {
  const pending = {
    id: "k1",
    project_id: "p1",
    project_name: "Brand refresh",
    title: "Project kickoff",
    intro_message: null,
    question_count: 5,
    required_count: 3,
    sent_at: "2026-09-20T00:00:00Z",
    last_nudged_at: null,
  };

  it("puts a pending kickoff at the top of the warnings, after anything overdue", () => {
    const items = buildAttentionItems({
      kickoffs: [pending],
      proposals: [proposal()],
      invoices: [invoice({ id: "late", display_status: "overdue", due_date: "2026-09-20" })],
      conversations: [],
      meetings: [],
      now: NOW,
    });
    expect(items.map((item) => item.id)).toEqual(["invoice-late", "kickoff-k1", "proposal-prop-1"]);
    expect(items[1]).toMatchObject({
      kind: "kickoff",
      title: "Complete the kickoff for Brand refresh",
      detail: "5 questions · 3 required",
      href: "/portal/projects/p1/kickoff",
    });
  });

  it("summarizes question counts", () => {
    expect(kickoffQuestionSummary({ question_count: 1, required_count: 1 })).toBe("1 question");
    expect(kickoffQuestionSummary({ question_count: 4, required_count: 0 })).toBe("4 questions");
    expect(kickoffQuestionSummary({ question_count: 4, required_count: 2 })).toBe("4 questions · 2 required");
  });

  it("changes the invite key when a kickoff is added or nudged, not when order changes", () => {
    const other = { id: "k2", last_nudged_at: null };
    const base = kickoffInviteKey([pending, other]);
    expect(kickoffInviteKey([other, pending])).toBe(base);
    expect(kickoffInviteKey([pending])).not.toBe(base);
    expect(kickoffInviteKey([{ ...pending, last_nudged_at: "2026-09-26T00:00:00Z" }, other])).not.toBe(base);
  });
});

describe("buildPortalSummary", () => {
  function activeProject(overrides: Partial<PortalProject> = {}): PortalProject {
    return {
      id: "p1",
      name: "Brand refresh",
      description: null,
      status: "active",
      start_date: null,
      due_date: "2026-09-28",
      progress: { done_tasks: 3, total_tasks: 5, percent: 60 },
      ...overrides,
    };
  }

  function summarize(input: {
    projects?: PortalProject[];
    invoices?: PortalInvoice[];
    proposals?: PortalProposal[];
    conversations?: Conversation[];
    meetings?: PortalMeeting[];
  }) {
    const { projects = [], invoices = [], proposals = [], conversations = [], meetings = [] } = input;
    const attention = buildAttentionItems({ proposals, invoices, conversations, meetings, now: NOW });
    return buildPortalSummary({
      attention,
      projects,
      invoices,
      conversations,
      meetings,
      agencyName: "Foundry Frame",
      now: NOW,
    });
  }

  it("says in one sentence what is waiting on the client, worst first", () => {
    const summary = summarize({
      invoices: [invoice({ display_status: "overdue", due_date: "2026-09-20" })],
      proposals: [proposal()],
      conversations: [conversation({ id: "c1", unread_count: 2 }), conversation({ id: "c2", unread_count: 1 })],
    });

    expect(summary.tone).toBe("danger");
    expect(summary.headline).toBe("Waiting on you: an overdue invoice, a proposal to review and 3 unread messages.");
  });

  it("is reassuring when nothing needs the client", () => {
    const summary = summarize({
      projects: [activeProject()],
      invoices: [invoice({ display_status: "paid", amount_due_cents: 0 })],
    });

    expect(summary.tone).toBe("positive");
    expect(summary.headline).toBe("Nothing needs you right now — Foundry Frame is working on your project.");
    expect(summary.nextSteps).toEqual([]);
    expect(summary.facts).toEqual([
      { id: "money", tone: "positive", text: "All invoices are paid", href: "/portal/invoices" },
    ]);
  });

  it("caps the next steps and counts the rest", () => {
    const summary = summarize({
      invoices: [1, 2, 3, 4, 5].map((n) => invoice({ id: `inv-${n}`, number: `INV-000${n}` })),
    });

    expect(summary.nextSteps).toHaveLength(3);
    expect(summary.moreSteps).toBe(2);
    expect(summary.headline).toBe("Waiting on you: 5 invoices to pay.");
    expect(summary.facts[0]).toMatchObject({ tone: "warn", text: "$500.00 outstanding across 5 invoices" });
  });

  it("lists open projects only, in-flight first, with progress and due date", () => {
    const summary = summarize({
      projects: [
        activeProject({ id: "done", status: "completed" }),
        activeProject({ id: "plan", status: "planning", due_date: null }),
        activeProject({ id: "live" }),
      ],
    });

    expect(summary.projects.map((p) => p.id)).toEqual(["live", "plan"]);
    expect(summary.projects[0]).toMatchObject({
      percent: 60,
      due: { label: "Due in 3 days", tone: "soon" },
      href: "/portal/projects/live",
    });
    expect(summary.projects[1].due).toBeNull();
    expect(summary.moreProjects).toBe(0);
  });

  it("shows the next meeting as a fact unless it is already a next step", () => {
    const later = meeting({ id: "m-later", starts_at: "2026-10-05T15:00:00Z" });
    const soon = meeting({ id: "m-soon", starts_at: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString() });

    expect(summarize({ meetings: [later] }).facts).toEqual([
      expect.objectContaining({ id: "meeting", at: later.starts_at }),
    ]);
    expect(summarize({ meetings: [later, soon] }).facts).toEqual([]);
  });

  it("only treats an explicit cookie value as the summary view", () => {
    expect(parseHomeView("summary")).toBe("summary");
    expect(parseHomeView("full")).toBe("full");
    expect(parseHomeView(undefined)).toBe("full");
  });
});
