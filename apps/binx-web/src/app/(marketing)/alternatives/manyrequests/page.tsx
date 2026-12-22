/**
 * page.tsx - manyrequests alternative
 *
 * Copy and sources live in lib/comparisons.ts.
 *
 * @module apps/binx-web/src/app/(marketing)/alternatives/manyrequests/page.tsx
 */
import { COMPARISONS } from "@/lib/comparisons";
import ComparisonPage, { comparisonMetadata } from "@/components/marketing/ComparisonPage/ComparisonPage";

export const metadata = comparisonMetadata(COMPARISONS["manyrequests"]);

const Page = () => <ComparisonPage comparison={COMPARISONS["manyrequests"]} />;

export default Page;
