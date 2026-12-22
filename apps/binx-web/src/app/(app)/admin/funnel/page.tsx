/**
 * page.tsx - Signup funnel (Binx team)
 *
 * Where people drop out between opening the signup page and inviting their
 * first client, plus use of the public demo, and which sources they came from.
 *
 * @module apps/binx-web/src/app/(app)/admin/funnel/page.tsx
 */
import type { Metadata } from "next";
import Link from "next/link";

import { getFunnelReport } from "@/lib/admin-funnel";

import shared from "../page.module.scss";
import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Signup funnel" };

const RANGES = [7, 30, 90];

const percent = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–";

const FunnelPage = async ({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) => {
  const requested = Number((await searchParams).days);
  const days = RANGES.includes(requested) ? requested : 30;
  const report = await getFunnelReport(days);

  return (
    <div>
      <span className={shared.eyebrow}>Binx team</span>
      <h1 className={shared.title}>Signup funnel</h1>
      <p className={shared.subtitle}>
        Accounts created in the last {days} days and how far they got. Client
        contacts, invited teammates and the Binx team are left out. Page views
        count each visit to signup, not each person.
      </p>

      <nav className={styles.ranges} aria-label="Date range">
        {RANGES.map((range) => (
          <Link
            key={range}
            href={`/admin/funnel?days=${range}`}
            aria-current={range === days ? "page" : undefined}
          >
            {range} days
          </Link>
        ))}
      </nav>

      <p className={shared.subtitle}>
        Live demo: {report.demo_started} started, {report.demo_finished} finished
        ({percent(report.demo_finished, report.demo_started)}). Not part of the
        steps below, because signing up doesn&apos;t need it.
      </p>

      <div className={shared.body}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">Count</th>
              <th scope="col">From previous step</th>
            </tr>
          </thead>
          <tbody>
            {report.steps.map((step, i) => (
              <tr key={step.key}>
                <th scope="row">{step.label}</th>
                <td>{step.count}</td>
                <td>{i === 0 ? "–" : percent(step.count, report.steps[i - 1].count)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">Signup views</th>
              <th scope="col">Accounts</th>
            </tr>
          </thead>
          <tbody>
            {report.sources.map((row) => (
              <tr key={row.source}>
                <th scope="row">{row.source}</th>
                <td>{row.views}</td>
                <td>{row.signups}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default FunnelPage;
