/**
 * page.tsx - filestage alternative
 *
 * Copy and sources live in lib/comparisons.ts.
 *
 * @module apps/binx-web/src/app/(marketing)/alternatives/filestage/page.tsx
 */
import { COMPARISONS } from "@/lib/comparisons";
import ComparisonPage, { comparisonMetadata } from "@/components/marketing/ComparisonPage/ComparisonPage";

export const metadata = comparisonMetadata(COMPARISONS["filestage"]);

const Page = () => <ComparisonPage comparison={COMPARISONS["filestage"]} />;

export default Page;
