/**
 * page.tsx - one paid plan (/pricing/starter, /pricing/pro, /pricing/scale)
 *
 * The "Learn more" page behind each pricing card. Each carries a single
 * Product in JSON-LD, which is what search engines' product results expect.
 * Free has no page: it isn't something you buy.
 *
 * @module apps/binx-web/src/app/(marketing)/pricing/[plan]/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  LAUNCH_DISCOUNT_ENABLED,
  TRIAL_DAYS,
  TRIAL_DISCOUNT_PERCENT_OFF,
  breadcrumbJsonLd,
  marketingOpenGraph,
  planProductJsonLd,
} from "@/lib/site";
import { LIMIT_LABELS, PLAN_LIMITS, PLAN_PAGES, findPlanPage } from "@/lib/plan-pages";
import { PLATFORM_FEE_LABEL } from "@/lib/payment-fees";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../../marketing.module.scss";

export const dynamicParams = false;

export function generateStaticParams() {
  return PLAN_PAGES.map((page) => ({ plan: page.slug }));
}

interface PlanPageProps {
  params: Promise<{ plan: string }>;
}

export async function generateMetadata({ params }: PlanPageProps): Promise<Metadata> {
  const found = findPlanPage((await params).plan);
  if (!found) return {};
  const { seoTitle, metaDescription, slug } = found.page;
  return {
    title: seoTitle,
    description: metaDescription,
    alternates: { canonical: `/pricing/${slug}` },
    ...marketingOpenGraph(seoTitle, metaDescription, `/pricing/${slug}`),
  };
}

const PlanPage = async ({ params }: PlanPageProps) => {
  const found = findPlanPage((await params).plan);
  if (!found) notFound();
  const { page, plan } = found;

  const limits = PLAN_LIMITS[page.slug];
  const previousLimits = PLAN_LIMITS[page.previous];
  const previousName = page.previous[0].toUpperCase() + page.previous.slice(1);
  const others = PLAN_PAGES.filter((other) => other.slug !== page.slug);
  const signupHref = `/auth/signup?plan=${page.slug}`;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            planProductJsonLd(plan),
            breadcrumbJsonLd(plan.name, `/pricing/${page.slug}`, { name: "Pricing", path: "/pricing" }),
          ]),
        }}
      />

      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.container}>
          <div className={styles.heroInner}>
            <span className={styles.eyebrow}>{plan.name} plan</span>
            <h1 className={styles.h1}>{page.heading}</h1>
            <p className={styles.lead}>{page.intro}</p>
            <p className={styles.lead}>
              ${plan.price} per month, plus {PLATFORM_FEE_LABEL} on invoices your clients pay online.{" "}
              {TRIAL_DAYS} days free, no card needed.
              {LAUNCH_DISCOUNT_ENABLED &&
                ` Convert during the trial or shortly after and take ${TRIAL_DISCOUNT_PERCENT_OFF}% off your first 3 months.`}
            </p>
            <div className={`${styles.btnRow} ${styles.heroActions}`}>
              <Link href={signupHref} className={styles.btnPrimary}>
                {plan.cta}
              </Link>
              <Link href="/pricing" className={styles.btnGhost}>
                Compare all plans
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.sectionTight}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>What {plan.name} adds.</h2>
            <p className={styles.lead}>{plan.blurb}</p>
          </div>
          <div className={styles.grid}>
            {page.highlights.map((item) => (
              <div key={item.title} className={styles.card}>
                <h3 className={styles.cardTitle}>{item.title}</h3>
                <p className={styles.cardText}>{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>
              {plan.name} compared with {previousName}.
            </h2>
          </div>
          <table className={styles.planTable}>
            <thead>
              <tr>
                <th scope="col">Limit</th>
                <th scope="col">{previousName}</th>
                <th scope="col">{plan.name}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(LIMIT_LABELS).map(([key, label]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>{previousLimits[key as keyof typeof LIMIT_LABELS]}</td>
                  <td>{limits[key as keyof typeof LIMIT_LABELS]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>Everything on the plan.</h2>
          </div>
          <ul className={styles.priceList}>
            {plan.features.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
          <p className={styles.cardText}>
            Cancel any time from Settings. Cancelling stops the next renewal and doesn&apos;t refund the
            current billing period. See the <Link href="/terms">terms</Link>.
          </p>
          <p className={styles.cardText}>
            Looking at a different size?{" "}
            {others.map((other, index) => (
              <span key={other.slug}>
                {index > 0 && " or "}
                <Link href={`/pricing/${other.slug}`}>
                  the {findPlanPage(other.slug)?.plan.name} plan
                </Link>
              </span>
            ))}
            .
          </p>
        </div>
      </section>

      <MarketingCta
        heading={`Try ${plan.name} for ${TRIAL_DAYS} days.`}
        sub="No card needed to start."
        primary={{ href: signupHref, label: plan.cta }}
      />
    </>
  );
};

export default PlanPage;
