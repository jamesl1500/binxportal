/**
 * GlobalSearch.tsx
 *
 * The header's search: a search-field-shaped trigger plus ⌘K/Ctrl+K (and
 * "/" when you're not typing somewhere), opening a command-palette dialog
 * that finds leads, clients, projects, tasks, invoices, proposals,
 * services, teammates, files and app pages. A client match also offers
 * "View <client>'s portal" — the read-only staff preview, in a new tab.
 *
 * Two passes per query, both through server actions:
 *  1. `searchAction`, as you type (debounced): ranked name/keyword matches.
 *  2. `interpretSearchAction`, only when the first pass says the query reads
 *     like a question ("overdue invoices for acme"): its results lead the
 *     list under "Best matches", with a plain summary of what's shown. They
 *     are real records filtered in the database, never generated text, so
 *     the box doesn't present itself as anything but search.
 *
 * Every reply is tagged with the query it answers; a reply for a query
 * that's since changed is dropped, so results never flash stale.
 *
 * @module apps/binx-web/src/components/search/GlobalSearch/GlobalSearch.tsx
 * @author Binx Portal
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowRight,
  Building2,
  CornerDownLeft,
  Eye,
  FileSignature,
  FileText,
  FolderKanban,
  LoaderCircle,
  Package,
  Receipt,
  Search,
  SquareCheck,
  Target,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import {
  interpretSearchAction,
  searchAction,
} from "@/app/(app)/search/actions";
import { formatMoneyCents } from "@/lib/money";
import { portalPreviewHref } from "@/lib/portal-preview-links";
import {
  type InterpretedResults,
  type SearchHit,
  type SearchKind,
  type SearchPage,
  SEARCH_KIND_LABEL,
  matchSearchPages,
  searchStatusLabel,
} from "@/lib/search-client";

import styles from "./GlobalSearch.module.scss";

const SEARCH_DEBOUNCE_MS = 120;
// Wait for a pause in typing before the slower question-reading pass.
const INTERPRET_DEBOUNCE_MS = 450;
const MIN_QUERY_LENGTH = 2;

const KIND_ICON: Record<SearchKind, LucideIcon> = {
  client: Building2,
  project: FolderKanban,
  lead: Target,
  task: SquareCheck,
  invoice: Receipt,
  proposal: FileSignature,
  service: Package,
  member: UserRound,
  file: FileText,
};

const KIND_ORDER: SearchKind[] = [
  "client",
  "project",
  "lead",
  "task",
  "invoice",
  "proposal",
  "service",
  "member",
  "file",
];

interface Section {
  key: string;
  title: string;
  note?: string;
  items: Entry[];
}

type Entry =
  | { type: "page"; key: string; page: SearchPage }
  | { type: "hit"; key: string; hit: SearchHit }
  | { type: "preview"; key: string; clientId: string; clientName: string };

/** How many matching clients get a "View portal" entry. */
const MAX_PORTAL_PREVIEWS = 3;

function dueLabel(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return `Due ${date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}`;
}

function hitMeta(hit: SearchHit): string | null {
  if (hit.amount_cents != null && hit.currency) {
    return formatMoneyCents(hit.amount_cents, hit.currency);
  }
  if (hit.due_date && hit.status !== "done") {
    return dueLabel(hit.due_date);
  }
  return null;
}

/**
 * The dialog's sections: matching pages, then "Best matches" from the
 * interpretation, then the instant hits grouped by kind (best group first),
 * minus anything already shown above.
 */
export function buildSections(
  query: string,
  hits: SearchHit[],
  interpreted: InterpretedResults | null,
): Section[] {
  const sections: Section[] = [];
  const pages = matchSearchPages(query);
  if (pages.length > 0) {
    sections.push({
      key: "pages",
      title: "Go to",
      items: pages.map((page) => ({ type: "page", key: `page:${page.href}`, page })),
    });
  }

  const shown = new Set<string>();
  if (interpreted?.interpreted && interpreted.hits.length > 0) {
    sections.push({
      key: "best",
      title: "Best matches",
      note: interpreted.summary ?? undefined,
      items: interpreted.hits.map((hit) => {
        shown.add(`${hit.kind}:${hit.id}`);
        return { type: "hit", key: `best:${hit.kind}:${hit.id}`, hit };
      }),
    });
  }

  // Groups in the order of each group's best hit (hits arrive ranked).
  const groups = new Map<SearchKind, SearchHit[]>();
  for (const hit of hits) {
    if (shown.has(`${hit.kind}:${hit.id}`)) continue;
    const group = groups.get(hit.kind) ?? [];
    group.push(hit);
    groups.set(hit.kind, group);
  }
  const ordered = [...groups.keys()].sort((a, b) => {
    const firstA = hits.findIndex((hit) => hit.kind === a);
    const firstB = hits.findIndex((hit) => hit.kind === b);
    return firstA - firstB || KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b);
  });
  for (const kind of ordered) {
    sections.push({
      key: kind,
      title: SEARCH_KIND_LABEL[kind],
      items: (groups.get(kind) ?? []).map((hit) => ({
        type: "hit",
        key: `${hit.kind}:${hit.id}`,
        hit,
      })),
    });
  }

  // Last, so it never takes the top spot from the records themselves.
  const clients = [...(interpreted?.hits ?? []), ...hits].filter(
    (hit, index, all) =>
      hit.kind === "client" &&
      all.findIndex((other) => other.kind === "client" && other.id === hit.id) === index,
  );
  if (clients.length > 0) {
    sections.push({
      key: "portal-preview",
      title: "Client portal",
      items: clients.slice(0, MAX_PORTAL_PREVIEWS).map((hit) => ({
        type: "preview",
        key: `preview:${hit.id}`,
        clientId: hit.id,
        clientName: hit.title,
      })),
    });
  }
  return sections;
}

function entryLabels(entry: Entry): {
  Icon: LucideIcon;
  title: string;
  subtitle: string | null | undefined;
} {
  if (entry.type === "page") {
    return { Icon: ArrowRight, title: entry.page.label, subtitle: "Page" };
  }
  if (entry.type === "preview") {
    return {
      Icon: Eye,
      title: `View ${entry.clientName}'s portal`,
      subtitle: "See it as they do · read-only, new tab",
    };
  }
  return {
    Icon: KIND_ICON[entry.hit.kind],
    title: entry.hit.title,
    subtitle: entry.hit.subtitle,
  };
}

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

interface GlobalSearchProps {
  agencyId: string;
}

const GlobalSearch = ({ agencyId }: GlobalSearchProps) => {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [interpreted, setInterpreted] = useState<InterpretedResults | null>(null);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [isInterpreting, setIsInterpreting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const latestQuery = useRef("");
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interpretTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isShortcut =
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      const isSlash =
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditable(event.target);
      if (isShortcut || (isSlash && !isOpen)) {
        event.preventDefault();
        setIsOpen((open) => (isShortcut ? !open : true));
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      if (interpretTimer.current) clearTimeout(interpretTimer.current);
    },
    [],
  );

  const clearTimers = () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (interpretTimer.current) clearTimeout(interpretTimer.current);
  };

  const runInterpret = (text: string) => {
    setIsInterpreting(true);
    void interpretSearchAction(agencyId, text).then((result) => {
      if (latestQuery.current !== text) return;
      setIsInterpreting(false);
      setInterpreted(result?.interpreted ? result : null);
    });
  };

  const runSearch = (text: string) => {
    void searchAction(agencyId, text).then((result) => {
      if (latestQuery.current !== text) return;
      setIsSearching(false);
      setSearchedQuery(text);
      if (result.error || !result.results) {
        setError(result.error ?? "Search isn't available right now");
        setHits([]);
        return;
      }
      setError(null);
      setHits(result.results.hits);
      if (result.results.can_interpret) {
        interpretTimer.current = setTimeout(
          () => runInterpret(text),
          INTERPRET_DEBOUNCE_MS,
        );
      }
    });
  };

  const handleQueryChange = (value: string) => {
    setQuery(value);
    setActiveIndex(0);
    clearTimers();
    const text = value.trim();
    latestQuery.current = text;
    setInterpreted(null);
    setIsInterpreting(false);
    if (text.length < MIN_QUERY_LENGTH) {
      setHits([]);
      setSearchedQuery("");
      setIsSearching(false);
      setError(null);
      return;
    }
    setIsSearching(true);
    searchTimer.current = setTimeout(() => runSearch(text), SEARCH_DEBOUNCE_MS);
  };

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (!open) {
      clearTimers();
      latestQuery.current = "";
      setQuery("");
      setHits([]);
      setInterpreted(null);
      setSearchedQuery("");
      setIsSearching(false);
      setIsInterpreting(false);
      setError(null);
      setActiveIndex(0);
    }
  };

  const trimmed = query.trim();
  const sections = buildSections(trimmed, hits, interpreted);
  const entries = sections.flatMap((section) => section.items);
  const active = Math.min(activeIndex, Math.max(entries.length - 1, 0));

  const go = (entry: Entry) => {
    if (entry.type === "preview") {
      // Its own tab, like every "View as client"; Exit comes back here.
      window.open(
        portalPreviewHref({
          clientId: entry.clientId,
          returnTo: window.location.pathname,
        }),
        "_blank",
        "noopener",
      );
    } else {
      router.push(entry.type === "page" ? entry.page.href : entry.hit.url);
    }
    handleOpenChange(false);
  };

  const scrollToEntry = (index: number) => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (entries.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (active + step + entries.length) % entries.length;
      setActiveIndex(next);
      scrollToEntry(next);
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(entries[active]);
    }
  };

  const tooShort = trimmed.length < MIN_QUERY_LENGTH;
  const settled = !isSearching && searchedQuery === trimmed;
  const noResults = !tooShort && settled && !error && entries.length === 0 && !isInterpreting;
  const activeId = entries[active] ? `search-option-${active}` : undefined;
  // Where each section's items start in the flat, keyboard-navigable list.
  const sectionStarts = sections.map((_, i) =>
    sections.slice(0, i).reduce((sum, section) => sum + section.items.length, 0),
  );

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setIsOpen(true)}
        aria-label="Search (⌘K)"
        title="Search (⌘K)"
      >
        <Search className={styles.triggerIcon} aria-hidden="true" />
        <span className={styles.triggerText} aria-hidden="true">
          Search
        </span>
        <kbd className={styles.triggerKbd} aria-hidden="true">
          ⌘K
        </kbd>
      </button>

      <Dialog.Root open={isOpen} onOpenChange={handleOpenChange}>
        <Dialog.Portal>
          <Dialog.Backdrop className={styles.backdrop} />
          <Dialog.Popup className={styles.dialog} aria-label="Search">
            <Dialog.Title className={styles.srOnly}>Search</Dialog.Title>
            <div className={styles.inputRow}>
              {isSearching || isInterpreting ? (
                <LoaderCircle
                  className={`${styles.inputIcon} ${styles.spin}`}
                  aria-hidden="true"
                />
              ) : (
                <Search className={styles.inputIcon} aria-hidden="true" />
              )}
              <input
                className={styles.input}
                value={query}
                onChange={(event) => handleQueryChange(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search clients, projects, invoices, people…"
                aria-label="Search"
                role="combobox"
                aria-expanded={entries.length > 0}
                aria-controls="global-search-results"
                aria-activedescendant={activeId}
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                autoFocus
              />
              <kbd className={styles.escKbd} aria-hidden="true">
                Esc
              </kbd>
            </div>

            <div
              ref={listRef}
              id="global-search-results"
              className={styles.results}
              role="listbox"
              aria-label="Search results"
            >
              {tooShort && (
                <p className={styles.hint}>
                  Find anything by name, email or invoice number, or ask for
                  what you need, like{" "}
                  <span className={styles.example}>overdue invoices</span> or{" "}
                  <span className={styles.example}>my tasks due this week</span>.
                </p>
              )}
              {error && <p className={styles.hint}>{error}</p>}
              {noResults && (
                <p className={styles.hint}>
                  Nothing matches “{trimmed}”. Try fewer words, or part of a
                  name.
                </p>
              )}

              {sections.map((section, sectionIndex) => (
                <div key={section.key} className={styles.section} role="group" aria-label={section.title}>
                  <div className={styles.sectionHeader}>
                    <span className={styles.sectionTitle}>{section.title}</span>
                    {section.note && (
                      <span className={styles.sectionNote}>{section.note}</span>
                    )}
                  </div>
                  {section.items.map((entry, entryIndex) => {
                    const itemIndex = sectionStarts[sectionIndex] + entryIndex;
                    const isActive = itemIndex === active;
                    const { Icon, title, subtitle } = entryLabels(entry);
                    const status = entry.type === "hit" ? searchStatusLabel(entry.hit) : null;
                    const meta = entry.type === "hit" ? hitMeta(entry.hit) : null;
                    return (
                      <div
                        key={entry.key}
                        id={`search-option-${itemIndex}`}
                        data-index={itemIndex}
                        role="option"
                        aria-selected={isActive}
                        className={styles.option}
                        data-active={isActive}
                        onPointerMove={() => {
                          if (!isActive) setActiveIndex(itemIndex);
                        }}
                        onClick={() => go(entry)}
                      >
                        <span className={styles.optionIcon} aria-hidden="true">
                          <Icon />
                        </span>
                        <span className={styles.optionText}>
                          <span className={styles.optionTitle}>{title}</span>
                          {subtitle && (
                            <span className={styles.optionSubtitle}>{subtitle}</span>
                          )}
                        </span>
                        {status && <span className={styles.status}>{status}</span>}
                        {meta && <span className={styles.meta}>{meta}</span>}
                        {isActive && (
                          <CornerDownLeft className={styles.enterIcon} aria-hidden="true" />
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className={styles.footer} aria-hidden="true">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> to move
              </span>
              <span>
                <kbd>↵</kbd> to open
              </span>
              <span>
                <kbd>Esc</kbd> to close
              </span>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};

export default GlobalSearch;
