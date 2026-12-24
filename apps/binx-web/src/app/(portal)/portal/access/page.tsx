/**
 * page.tsx - Portal Account Access
 *
 * The accounts the agency asked this client to share: how to add the team to
 * each one, what is shared now, and how to take it back.
 *
 * @module apps/binx-web/src/app/(portal)/portal/access/page.tsx
 * @author Binx Portal
 */
import type { Metadata } from "next";

import { getPortalAccess, getPortalContext } from "@/lib/portal";
import PortalAccessList from "@/components/portal/PortalAccessList/PortalAccessList";
import PortalPageHeader from "@/components/portal/PortalPageHeader/PortalPageHeader";

import sharedStyles from "../page.module.scss";

export const metadata: Metadata = { title: "Account access" };

const PortalAccessPage = async () => {
  const [items, context] = await Promise.all([
    getPortalAccess(),
    getPortalContext(),
  ]);
  if (!context) return null;
  const agencyName = context.agency.name;

  return (
    <div className={sharedStyles.page}>
      <PortalPageHeader
        eyebrow="Account access"
        title="Account access"
        subtitle={`Add ${agencyName} to your accounts under their own login. You never need to share a password, and you can remove them at any time.`}
      />
      {items.length === 0 ? (
        <p className={sharedStyles.empty}>
          {agencyName} hasn&apos;t asked for access to any of your accounts.
        </p>
      ) : (
        <PortalAccessList items={items} agencyName={agencyName} />
      )}
    </div>
  );
};

export default PortalAccessPage;
