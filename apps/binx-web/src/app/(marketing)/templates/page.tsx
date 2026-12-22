/**
 * page.tsx - Studio templates
 *
 * The index of free templates (lib/templates.ts).
 *
 * @module apps/binx-web/src/app/(marketing)/templates/page.tsx
 */
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { breadcrumbJsonLd, marketingOpenGraph } from "@/lib/site";
import { TEMPLATES, TEMPLATES_PATH } from "@/lib/templates";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../marketing.module.scss";

const TITLE = "Free templates for design studios";
const DESCRIPTION =
  "A design approval form, a revision policy and a creative brief, written for small design and branding studios. Copy or download them, no email needed.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: TEMPLATES_PATH },
  ...marketingOpenGraph(TITLE, DESCRIPTION, TEMPLATES_PATH),
};

const TemplatesPage = () => (
  <>
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd("Templates", TEMPLATES_PATH)) }}
    />
    <section className={styles.hero}>
      <div className={styles.heroGlow} aria-hidden="true" />
      <div className={styles.container}>
        <div className={styles.heroInner}>
          <span className={styles.eyebrow}>Templates</span>
          <h1 className={styles.h1}>Paperwork for studios that would rather design.</h1>
          <p className={styles.lead}>
            Three documents that prevent most client disagreements. Copy one, change the wording to suit you, and send
            it today.
          </p>
        </div>
      </div>
    </section>
    <section className={styles.sectionTight}>
      <div className={styles.container}>
        <div className={styles.grid}>
          {TEMPLATES.map((template) => (
            <Link
              key={template.slug}
              href={`${TEMPLATES_PATH}/${template.slug}`}
              className={`${styles.card} ${styles.cardLink}`}
            >
              <h2 className={styles.cardTitle}>{template.name}</h2>
              <p className={styles.cardText}>{template.intro}</p>
              <span className={styles.cardLinkArrow}>
                Get the template <ArrowRight aria-hidden="true" />
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
    <MarketingCta
      heading="Or skip the forms."
      sub="Send the design, get a clear yes. Free for your first three clients."
      secondary={{ href: "/demo", label: "Try the live demo" }}
    />
  </>
);

export default TemplatesPage;
