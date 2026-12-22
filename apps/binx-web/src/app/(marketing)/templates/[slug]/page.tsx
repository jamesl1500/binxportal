/**
 * page.tsx - One studio template
 *
 * The whole template on the page, with copy and download buttons.
 *
 * @module apps/binx-web/src/app/(marketing)/templates/[slug]/page.tsx
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { breadcrumbJsonLd, marketingOpenGraph } from "@/lib/site";
import { findTemplate, TEMPLATES, TEMPLATES_PATH } from "@/lib/templates";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";
import TemplateActions from "@/components/marketing/TemplateActions/TemplateActions";

import styles from "../../marketing.module.scss";
import pageStyles from "./page.module.scss";

interface TemplatePageProps {
  params: Promise<{ slug: string }>;
}

export const dynamicParams = false;
export const generateStaticParams = () => TEMPLATES.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: TemplatePageProps): Promise<Metadata> {
  const template = findTemplate((await params).slug);
  if (!template) return {};
  const path = `${TEMPLATES_PATH}/${template.slug}`;
  return {
    title: template.title,
    description: template.metaDescription,
    alternates: { canonical: path },
    ...marketingOpenGraph(template.title, template.metaDescription, path),
  };
}

const TemplatePage = async ({ params }: TemplatePageProps) => {
  const template = findTemplate((await params).slug);
  if (!template) notFound();

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            breadcrumbJsonLd(template.name, `${TEMPLATES_PATH}/${template.slug}`, {
              name: "Templates",
              path: TEMPLATES_PATH,
            }),
          ),
        }}
      />
      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.container}>
          <div className={styles.heroInner}>
            <span className={styles.eyebrow}>Free template</span>
            <h1 className={styles.h1}>{template.heading}</h1>
            <p className={styles.lead}>{template.intro}</p>
            <TemplateActions target="template" fileName={template.slug} />
          </div>

          <article id="template" className={pageStyles.sheet}>
            <h2>{template.name}</h2>
            {template.sections.map((section) => (
              <div key={section.heading}>
                <h3>{section.heading}</h3>
                {section.text && <p>{section.text}</p>}
                {section.items && (
                  <ul>
                    {section.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                {section.fields?.map((field) => (
                  <p key={field}>
                    {field}
                    {field.endsWith("?") ? " " : ": "}
                    <span className={pageStyles.blank}>____________________</span>
                  </p>
                ))}
              </div>
            ))}
          </article>
          <p className={pageStyles.caution}>
            A starting point, not legal advice. If it goes into a contract, have someone qualified read it first.
          </p>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>Getting the most from it.</h2>
          </div>
          <div className={styles.grid}>
            {template.tips.map((tip) => (
              <article key={tip.title} className={styles.card}>
                <h3 className={styles.cardTitle}>{tip.title}</h3>
                <p className={styles.cardText}>{tip.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <h2 className={styles.h2}>The same thing, without the form.</h2>
            <p className={styles.lead}>{template.inBinx.text}</p>
            <Link href={template.inBinx.href} className={styles.faqFooterLink}>
              {template.inBinx.label} →
            </Link>
          </div>
          <p className={styles.faqRelated}>
            More templates:{" "}
            {TEMPLATES.filter((other) => other.slug !== template.slug).map((other, i) => (
              <span key={other.slug}>
                {i > 0 && " · "}
                <Link href={`${TEMPLATES_PATH}/${other.slug}`}>{other.name}</Link>
              </span>
            ))}
          </p>
        </div>
      </section>

      <MarketingCta
        heading="Try it as your client would."
        sub="The live demo takes about a minute. No signup."
        primary={{ href: "/demo", label: "Open the live demo" }}
        secondary={{ href: "/auth/signup", label: "Get started free" }}
      />
    </>
  );
};

export default TemplatePage;
