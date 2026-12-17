/**
 * SetupChecklist.tsx
 *
 * A new agency's next steps, on the dashboard: what onboarding used to ask up
 * front, offered once there's a workspace to see. Disappears when the first
 * two steps are done, or when dismissed.
 *
 * @module apps/binx-web/src/components/dashboard/SetupChecklist/SetupChecklist.tsx
 */
import Link from "next/link";

import { dismissSetupChecklistAction } from "@/app/(app)/dashboard/setup-actions";

import styles from "./SetupChecklist.module.scss";

interface SetupChecklistProps {
  agencyId: string;
  hasClient: boolean;
  hasProject: boolean;
}

const SetupChecklist = ({
  agencyId,
  hasClient,
  hasProject,
}: SetupChecklistProps) => {
  const steps = [
    {
      done: hasClient,
      href: "/clients/new",
      title: "Add your first client",
      text: "Then invite them to their portal.",
    },
    {
      done: hasProject,
      // The same name as every other entry point ("New project"). Until a
      // client exists, the step says so instead of opening a form that can't
      // be submitted yet.
      href: hasClient ? "/projects/new" : "/clients/new",
      title: "New project",
      text: hasClient
        ? "Share work and collect approvals."
        : "Add a client first: every project belongs to one.",
    },
    {
      done: false,
      href: "/data",
      title: "Import from a spreadsheet",
      text: "Optional: bring clients, leads and more.",
    },
    {
      done: false,
      href: "/settings/invoicing",
      title: "Get paid online",
      text: "Optional: connect Stripe when you're ready to invoice.",
    },
  ];

  return (
    <section className={styles.card} aria-labelledby="setup-checklist-title">
      <div className={styles.head}>
        <h2 id="setup-checklist-title" className={styles.title}>
          Get set up
        </h2>
        <form action={dismissSetupChecklistAction.bind(null, agencyId)}>
          <button type="submit" className={styles.dismiss}>
            Dismiss
          </button>
        </form>
      </div>
      <ul className={styles.list}>
        {steps.map((step) => (
          <li key={step.title} className={styles.item} data-done={step.done}>
            <Link href={step.href} className={styles.link}>
              <strong>
                {step.title}
                {step.done && " ✓"}
              </strong>
              <span>{step.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default SetupChecklist;
