/**
 * page.tsx - approval-studio alternative
 *
 * Copy and sources live in lib/comparisons.ts.
 *
 * @module apps/binx-web/src/app/(marketing)/alternatives/approval-studio/page.tsx
 */
import { COMPARISONS } from "@/lib/comparisons";
import ComparisonPage, { comparisonMetadata } from "@/components/marketing/ComparisonPage/ComparisonPage";

export const metadata = comparisonMetadata(COMPARISONS["approval-studio"]);

const Page = () => <ComparisonPage comparison={COMPARISONS["approval-studio"]} />;

export default Page;
