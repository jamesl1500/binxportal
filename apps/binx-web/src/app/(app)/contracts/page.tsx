/**
 * page.tsx - Contracts
 *
 * The agency-wide contract list: a status-filterable table and a
 * "New contract" button. The (app) layout already guards for a signed-in
 * session with a current agency.
 *
 * @module apps/binx-web/src/app/(app)/contracts/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { redirect } from "next/navigation";

import { getCurrentAgencyContext } from "@/lib/agencies";
import { getContracts } from "@/lib/contracts";
import ContractsTable from "@/components/contracts/ContractsTable/ContractsTable";
import PageEnter from "@/components/ui/PageEnter/PageEnter";

import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Contracts" };

const ContractsPage = async () => {
  const { currentAgency } = await getCurrentAgencyContext();

  if (!currentAgency) {
    redirect("/onboarding/two");
  }

  const contracts = await getContracts(currentAgency.id);
  const draftCount = contracts.filter(
    (contract) => contract.status === "draft",
  ).length;

  return (
    <PageEnter>
      <div>
        <div className={styles.header}>
          <div>
            <span className={styles.eyebrow}>Contracts</span>
            <h1 className={styles.title}>Contracts</h1>
            <p className={styles.subtitle}>
              {contracts.length} total · {draftCount} draft
              {draftCount === 1 ? "" : "s"}
            </p>
          </div>

          <div className={styles.actions}>
            <Link href="/contracts/new" className={styles.newButton}>
              <Plus aria-hidden="true" />
              New contract
            </Link>
          </div>
        </div>

        <div className={styles.tableWrapper}>
          <ContractsTable contracts={contracts} />
        </div>
      </div>
    </PageEnter>
  );
};

export default ContractsPage;
