/**
 * ComparisonPage.tsx
 *
 * The shared page behind the approval-tool comparisons (lib/comparisons.ts):
 * a table with its source and date, when each tool is the better pick, and a
 * short FAQ.
 *
 * @module apps/binx-web/src/components/marketing/ComparisonPage/ComparisonPage.tsx
 */
import type { Metadata } from "next";
import Link from "next/link";

import type { Comparison } from "@/lib/comparisons";
import { breadcrumbJsonLd, marketingOpenGraph } from "@/lib/site";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";
import shared from "@/app/(marketing)/marketing.module.scss";

import styles from "./ComparisonPage.module.scss";

const pathOf = (comparison: Comparison) => `/alternatives/${comparison.slug}`;

export function comparisonMetadata(comparison: Comparison): Metadata {
  const { title, metaDescription } = comparison;
  return {
    title,
    description: metaDescription,
    alternates: { canonical: pathOf(comparison) },
    ...marketingOpenGraph(title, metaDescription, pathOf(comparison)),
  };
}

const ComparisonPage = ({ comparison }: { comparison: Comparison }) => {
  const { product } = comparison;
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: comparison.faq.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([faqJsonLd, breadcrumbJsonLd(comparison.title, pathOf(comparison))]),
        }}
      />
      <section className={shared.hero}>
        <div className={shared.heroGlow} aria-hidden="true" />
        <div className={shared.container}>
          <div className={shared.heroInner}>
            <span className={shared.eyebrow}>{product} alternative</span>
            <h1 className={shared.h1}>{comparison.heading}</h1>
            <p className={shared.lead}>{comparison.intro}</p>
            <div className={`${shared.btnRow} ${shared.heroActions}`}>
              <Link href="/demo" className={shared.btnPrimary}>
                Try the live demo
              </Link>
              <Link href="/auth/signup" className={shared.btnGhost}>
                Get started free
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className={shared.sectionTight}>
        <div className={shared.container}>
          <h2 className={shared.h2}>Side by side.</h2>
          <div className={styles.scroll} role="region" aria-label={`Binx and ${product} compared`} tabIndex={0}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <td />
                  <th scope="col">Binx</th>
                  <th scope="col">{product}</th>
                </tr>
              </thead>
              <tbody>
                {comparison.rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td>{row.binx}</td>
                    <td>{row.them}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={styles.source}>
            From{" "}
            <a href={comparison.source} target="_blank" rel="noopener nofollow">
              {product}&apos;s pricing page
            </a>
            , read {comparison.checked}. “Not listed” means that page doesn&apos;t mention it. Spotted something out of
            date? <Link href="/contact">Tell us</Link> and we&apos;ll fix it.
          </p>
        </div>
      </section>

      <section className={`${shared.section} ${shared.sectionMuted}`}>
        <div className={shared.container}>
          <div className={`${shared.split} ${styles.reasons}`}>
            <div className={shared.splitBody}>
              <h2 className={shared.h3}>Pick {product} if</h2>
              <ul className={shared.splitList}>
                {comparison.chooseThem.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
            <div className={shared.splitBody}>
              <h2 className={shared.h3}>Pick Binx if</h2>
              <ul className={shared.splitList}>
                {comparison.chooseBinx.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className={shared.section}>
        <div className={shared.container}>
          <div className={shared.sectionHead}>
            <h2 className={shared.h2}>Good questions to ask first.</h2>
          </div>
          <div className={shared.faq}>
            {comparison.faq.map((item) => (
              <div key={item.q} className={shared.faqItem}>
                <h3 className={shared.faqQ}>{item.q}</h3>
                <p className={shared.faqA}>{item.a}</p>
              </div>
            ))}
          </div>
          <Link href="/client-approvals" className={shared.faqFooterLink}>
            How client approvals work in Binx →
          </Link>
        </div>
      </section>

      <MarketingCta
        heading="Send one design for sign-off."
        sub="Free for your first three clients. No card, no time limit."
      />
    </>
  );
};

export default ComparisonPage;
