/**
 * ContractsTable.tsx
 *
 * A sortable, status-filterable table of contracts. Rows link to the
 * contract detail page. Status is the server-derived `display_status`
 * (draft / sent / viewed / awaiting_countersign / signed / declined /
 * expired — "signed" covers both just-signed and fully executed, since
 * ContractRead carries no completed_at). Mirrors ProposalsTable, without
 * the price column since contracts carry no pricing.
 *
 * @module apps/binx-web/src/components/contracts/ContractsTable/ContractsTable.tsx
 * @author Binx Portal
 */
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";

import type { Contract } from "@/lib/contracts";
import { contractStatusLabel } from "@/lib/contracts-client";

import styles from "./ContractsTable.module.scss";

interface ContractsTableProps {
  contracts: Contract[];
  /** Show the client/lead column (agency-wide list) or hide it (a scoped tab). */
  showClient?: boolean;
  /** Base path for a row's detail link — defaults to the staff route. */
  linkBase?: string;
}

type SortKey = "title" | "recipient" | "display_status" | "created_at";
type SortDirection = "asc" | "desc";

const STATUS_ORDER = [
  "draft",
  "sent",
  "viewed",
  "awaiting_countersign",
  "signed",
  "declined",
  "expired",
];

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function recipientLabel(contract: Contract): string {
  return (
    contract.client_name ?? contract.lead_name ?? contract.recipient_name ?? "—"
  );
}

const ContractsTable = ({
  contracts,
  showClient = true,
  linkBase = "/contracts",
}: ContractsTableProps) => {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const contract of contracts) {
      counts.set(
        contract.display_status,
        (counts.get(contract.display_status) ?? 0) + 1,
      );
    }
    return counts;
  }, [contracts]);

  const visible = useMemo(() => {
    const filtered = contracts.filter(
      (contract) =>
        statusFilter === "all" || contract.display_status === statusFilter,
    );
    const direction = sortDirection === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let compared: number;
      if (sortKey === "display_status") {
        compared =
          STATUS_ORDER.indexOf(a.display_status) -
          STATUS_ORDER.indexOf(b.display_status);
      } else if (sortKey === "created_at") {
        compared = a.created_at.localeCompare(b.created_at);
      } else if (sortKey === "recipient") {
        compared = recipientLabel(a)
          .toLowerCase()
          .localeCompare(recipientLabel(b).toLowerCase());
      } else {
        compared = a.title.toLowerCase().localeCompare(b.title.toLowerCase());
      }
      if (compared !== 0) return compared * direction;
      return b.created_at.localeCompare(a.created_at);
    });
  }, [contracts, statusFilter, sortKey, sortDirection]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDirection(key === "created_at" ? "desc" : "asc");
  };

  const ariaSort = (key: SortKey): "ascending" | "descending" | "none" =>
    key === sortKey
      ? sortDirection === "asc"
        ? "ascending"
        : "descending"
      : "none";

  const SortIcon = ({ column }: { column: SortKey }) => {
    if (column !== sortKey)
      return <ChevronsUpDown className={styles.sortIcon} aria-hidden="true" />;
    return sortDirection === "asc" ? (
      <ArrowUp className={styles.sortIcon} aria-hidden="true" />
    ) : (
      <ArrowDown className={styles.sortIcon} aria-hidden="true" />
    );
  };

  const columns: [SortKey, string][] = [
    ["title", "Contract"],
    ...((showClient ? [["recipient", "Client / lead"]] : []) as [
      SortKey,
      string,
    ][]),
    ["display_status", "Status"],
    ["created_at", "Created"],
  ];

  const filters = [
    { value: "all", label: `All (${contracts.length})` },
    ...STATUS_ORDER.filter((status) => statusCounts.has(status)).map(
      (status) => ({
        value: status,
        label: `${contractStatusLabel(status)} (${statusCounts.get(status)})`,
      }),
    ),
  ];

  if (contracts.length === 0) {
    return <p className={styles.empty}>No contracts yet.</p>;
  }

  return (
    <div className={styles.wrapper}>
      <div
        className={styles.filters}
        role="group"
        aria-label="Filter contracts by status"
      >
        {filters.map((filter) => (
          <button
            key={filter.value}
            type="button"
            className={styles.filter}
            data-active={statusFilter === filter.value}
            onClick={() => setStatusFilter(filter.value)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              {columns.map(([key, label]) => (
                <th
                  key={key}
                  className={styles.headCell}
                  aria-sort={ariaSort(key)}
                >
                  <button
                    type="button"
                    className={styles.sortButton}
                    onClick={() => toggleSort(key)}
                  >
                    {label} <SortIcon column={key} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((contract) => (
              <tr key={contract.id} className={styles.row}>
                <td className={styles.cell}>
                  <Link
                    href={`${linkBase}/${contract.id}`}
                    className={styles.titleLink}
                  >
                    {contract.title}
                  </Link>
                </td>
                {showClient && (
                  <td className={styles.cell}>{recipientLabel(contract)}</td>
                )}
                <td className={styles.cell}>
                  <span
                    className={styles.status}
                    data-status={contract.display_status}
                  >
                    {contractStatusLabel(contract.display_status)}
                  </span>
                </td>
                <td className={`${styles.cell} ${styles.nowrap}`}>
                  {formatDate(contract.created_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {visible.length === 0 && (
        <p className={styles.empty}>No contracts with this status.</p>
      )}
    </div>
  );
};

export default ContractsTable;
