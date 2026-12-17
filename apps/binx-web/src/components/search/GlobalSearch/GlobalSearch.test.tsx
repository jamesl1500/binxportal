import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SearchHit } from "@/lib/search-client";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

const searchAction = vi.fn();
const interpretSearchAction = vi.fn();
vi.mock("@/app/(app)/search/actions", () => ({
  searchAction: (...args: unknown[]) => searchAction(...args),
  interpretSearchAction: (...args: unknown[]) => interpretSearchAction(...args),
}));

import GlobalSearch, { buildSections } from "./GlobalSearch";

const hit = (overrides: Partial<SearchHit>): SearchHit => ({
  kind: "project",
  id: "p1",
  title: "Website redesign",
  subtitle: "Acme",
  status: "active",
  url: "/projects/p1",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  interpretSearchAction.mockResolvedValue(null);
});

async function openAndType(text: string) {
  const user = userEvent.setup();
  render(<GlobalSearch agencyId="agency-1" />);
  await user.click(screen.getByRole("button", { name: /search/i }));
  const input = await screen.findByRole("combobox", { name: "Search" });
  await user.type(input, text);
  return { user, input };
}

describe("GlobalSearch", () => {
  it("opens on ⌘K / Ctrl+K and on / outside a text field", async () => {
    const user = userEvent.setup();
    render(<GlobalSearch agencyId="agency-1" />);

    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("combobox", { name: "Search" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("combobox", { name: "Search" })).not.toBeInTheDocument();

    await user.keyboard("/");
    expect(await screen.findByRole("combobox", { name: "Search" })).toBeInTheDocument();
  });

  it("groups results by kind and opens the highlighted one on Enter", async () => {
    searchAction.mockResolvedValue({
      results: {
        query: "acme",
        can_interpret: false,
        hits: [
          hit({ kind: "client", id: "c1", title: "Acme", subtitle: "Jo Bloggs", url: "/clients/c1" }),
          hit({}),
          hit({
            kind: "invoice",
            id: "i1",
            title: "INV-0042",
            status: "sent",
            url: "/invoices/i1",
            amount_cents: 125000,
            currency: "USD",
          }),
        ],
      },
    });

    const { user } = await openAndType("acme");

    const clients = await screen.findByRole("group", { name: "Clients" });
    expect(within(clients).getByText("Acme")).toBeInTheDocument();
    const invoices = screen.getByRole("group", { name: "Invoices" });
    expect(within(invoices).getByText("$1,250.00")).toBeInTheDocument();
    expect(within(invoices).getByText("Sent")).toBeInTheDocument();
    expect(searchAction).toHaveBeenCalledWith("agency-1", "acme");
    expect(interpretSearchAction).not.toHaveBeenCalled();

    await user.keyboard("{ArrowDown}{Enter}");
    expect(push).toHaveBeenCalledWith("/projects/p1");
  });

  it("leads with best matches when a question is understood", async () => {
    const late = hit({ kind: "invoice", id: "i9", title: "INV-0009", status: "sent", url: "/invoices/i9" });
    searchAction.mockResolvedValue({
      results: { query: "overdue invoices", can_interpret: true, hits: [late] },
    });
    interpretSearchAction.mockResolvedValue({
      query: "overdue invoices",
      interpreted: true,
      summary: "Invoices · overdue",
      hits: [late],
    });

    await openAndType("overdue invoices");

    const best = await screen.findByRole("group", { name: "Best matches" });
    expect(within(best).getByText("Invoices · overdue")).toBeInTheDocument();
    expect(within(best).getByText("INV-0009")).toBeInTheDocument();
    // Shown once, under best matches, not again in its kind's group.
    expect(screen.getAllByText("INV-0009")).toHaveLength(1);
    expect(interpretSearchAction).toHaveBeenCalledWith("agency-1", "overdue invoices");
  });

  it("drops a reply for a query that has since changed", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    searchAction
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValue({
        results: { query: "globex", can_interpret: false, hits: [hit({ title: "Globex launch" })] },
      });

    const { user, input } = await openAndType("ac");
    await vi.waitFor(() => expect(searchAction).toHaveBeenCalledTimes(1));
    await user.clear(input);
    await user.type(input, "globex");
    expect(await screen.findByText("Globex launch")).toBeInTheDocument();

    resolveFirst({ results: { query: "ac", can_interpret: false, hits: [hit({ title: "Stale result" })] } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Stale result")).not.toBeInTheDocument();
  });

  it("says so when nothing matches, and shows search errors inline", async () => {
    searchAction.mockResolvedValueOnce({ results: { query: "zzz", can_interpret: false, hits: [] } });
    const { user, input } = await openAndType("zzz");
    expect(await screen.findByText(/Nothing matches “zzz”/)).toBeInTheDocument();

    searchAction.mockResolvedValueOnce({ error: "Search isn't available right now" });
    await user.clear(input);
    await user.type(input, "qqq");
    expect(await screen.findByText("Search isn't available right now")).toBeInTheDocument();
  });

  it("never mentions AI", async () => {
    await openAndType("x");
    expect(screen.queryByText(/\bAI\b/)).not.toBeInTheDocument();
  });
});

describe("buildSections", () => {
  it("puts matching pages first and orders kind groups by their best hit", () => {
    const sections = buildSections(
      "invoices",
      [
        hit({ kind: "invoice", id: "i1", title: "INV-1" }),
        hit({ kind: "client", id: "c1", title: "Invoices Inc" }),
        hit({ kind: "invoice", id: "i2", title: "INV-2" }),
      ],
      null,
    );
    expect(sections.map((section) => section.title)).toEqual([
      "Go to",
      "Invoices",
      "Clients",
      "Client portal",
    ]);
    expect(sections[0].items).toHaveLength(2); // Invoices, Recurring invoices
    expect(sections[1].items).toHaveLength(2);
  });

  it("offers a portal preview for each matching client, last and at most three", () => {
    const clients = ["a", "b", "c", "d"].map((id) =>
      hit({ kind: "client", id, title: `Client ${id}` }),
    );
    const sections = buildSections("client", clients, {
      query: "client",
      interpreted: true,
      summary: null,
      hits: [clients[3]],
    });
    const preview = sections.at(-1)!;
    expect(preview.title).toBe("Client portal");
    // The best match's client leads; no client twice.
    expect(preview.items.map((item) => item.key)).toEqual([
      "preview:d",
      "preview:a",
      "preview:b",
    ]);
  });

  it("offers no portal preview without a client match", () => {
    const sections = buildSections("inv", [hit({ kind: "invoice", id: "i1" })], null);
    expect(sections.map((section) => section.key)).not.toContain("portal-preview");
  });
});
