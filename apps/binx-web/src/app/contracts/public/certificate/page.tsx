/**
 * Public Contract Signing Certificate Page
 *
 * `/contracts/public/certificate?token=...`: the signing certificate for a
 * signed contract, reached from the share link once it's signed. No session;
 * the token alone scopes it.
 *
 * @module apps/binx-web/src/app/contracts/public/certificate/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";
import Link from "next/link";

import { getPublicContractCertificate } from "@/lib/contracts";
import ContractCertificate from "@/components/contracts/ContractCertificate/ContractCertificate";

import styles from "../page.module.scss";

export const metadata: Metadata = {
  title: "Signing certificate",
  robots: { index: false, follow: false },
};

interface PageProps {
  searchParams: Promise<{ token?: string }>;
}

const PublicContractCertificatePage = async ({ searchParams }: PageProps) => {
  const { token } = await searchParams;

  let certificate: Awaited<ReturnType<typeof getPublicContractCertificate>> | null = null;
  let error = "This certificate link is missing its token.";
  if (token) {
    try {
      certificate = await getPublicContractCertificate(token);
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "This signing certificate isn't available.";
    }
  }

  if (!token || !certificate) {
    return (
      <div className={styles.page}>
        <div className={styles.card}>
          <span className={styles.eyebrow}>Signing certificate</span>
          <h1 className={styles.title}>Not available</h1>
          <p className={styles.error}>{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <Link href={`/contracts/public?token=${encodeURIComponent(token)}`} className={styles.backLink}>
          ← Back to the contract
        </Link>
        <ContractCertificate
          certificate={certificate}
          pdfHref={`/api/contracts/public/${encodeURIComponent(token)}/certificate`}
        />
      </div>
    </div>
  );
};

export default PublicContractCertificatePage;
