/**
 * page.tsx - one how-it-works guide (/how-it-works/[guide])
 *
 * Numbered steps, a screenshot, what the client sees, and the way to the
 * guides before and after. Content lives in lib/guides.ts.
 *
 * @module apps/binx-web/src/app/(marketing)/how-it-works/[guide]/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { GUIDES, HOW_IT_WORKS_PATH } from "@/lib/guides";
import { breadcrumbJsonLd, marketingOpenGraph } from "@/lib/site";
import MarketingCta from "@/components/marketing/MarketingCta/MarketingCta";

import styles from "../../marketing.module.scss";

export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map((guide) => ({ guide: guide.slug }));
}

interface GuidePageProps {
  params: Promise<{ guide: string }>;
}

export async function generateMetadata({ params }: GuidePageProps): Promise<Metadata> {
  const { guide: slug } = await params;
  const guide = GUIDES.find((g) => g.slug === slug);
  if (!guide) return {};
  const path = `${HOW_IT_WORKS_PATH}/${guide.slug}`;
  return {
    title: guide.seoTitle,
    description: guide.metaDescription,
    alternates: { canonical: path },
    ...marketingOpenGraph(guide.seoTitle, guide.metaDescription, path),
  };
}

const GuidePage = async ({ params }: GuidePageProps) => {
  const { guide: slug } = await params;
  const index = GUIDES.findIndex((g) => g.slug === slug);
  if (index === -1) notFound();
  const guide = GUIDES[index];
  const previous = GUIDES[index - 1];
  const next = GUIDES[index + 1];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            breadcrumbJsonLd(guide.name, `${HOW_IT_WORKS_PATH}/${guide.slug}`, {
              name: "How it works",
              path: HOW_IT_WORKS_PATH,
            }),
          ),
        }}
      />

      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.container}>
          <div className={styles.heroInner}>
            <span className={styles.eyebrow}>
              Step {index + 1} of {GUIDES.length}
            </span>
            <h1 className={styles.h1}>{guide.heading}</h1>
            <p className={styles.lead}>{guide.summary}</p>
          </div>
        </div>
      </section>

      <section className={styles.sectionTight}>
        <div className={`${styles.container} ${styles.guideLayout}`}>
          <nav aria-label="Guides" className={styles.guideNav}>
            <ol>
              {GUIDES.map((item) => (
                <li key={item.slug}>
                  <Link
                    href={`${HOW_IT_WORKS_PATH}/${item.slug}`}
                    aria-current={item.slug === guide.slug ? "page" : undefined}
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>

          <div className={styles.guideBody}>
            <ol className={styles.guideSteps}>
              {guide.steps.map((step) => (
                <li key={step.title}>
                  <h2 className={styles.h3}>{step.title}</h2>
                  <p className={styles.cardText}>{step.text}</p>
                </li>
              ))}
            </ol>

            <Image
              src={guide.image.src}
              alt={guide.image.alt}
              width={1600}
              height={1138}
              sizes="(min-width: 900px) 48rem, 100vw"
              className={styles.guideShot}
            />

            <div className={styles.card}>
              <h2 className={styles.cardTitle}>What your client sees</h2>
              <p className={styles.cardText}>{guide.clientView}</p>
            </div>

            <p className={styles.cardText}>
              <Link href={guide.related.href}>{guide.related.label}</Link>
            </p>

            <div className={styles.guidePager}>
              {previous ? (
                <Link href={`${HOW_IT_WORKS_PATH}/${previous.slug}`} className={styles.btnGhost}>
                  Previous: {previous.name}
                </Link>
              ) : (
                <Link href={HOW_IT_WORKS_PATH} className={styles.btnGhost}>
                  All guides
                </Link>
              )}
              {next ? (
                <Link href={`${HOW_IT_WORKS_PATH}/${next.slug}`} className={styles.btnPrimary}>
                  Next: {next.name}
                </Link>
              ) : (
                <Link href="/auth/signup" className={styles.btnPrimary}>
                  Create your workspace
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      <MarketingCta />
    </>
  );
};

export default GuidePage;
