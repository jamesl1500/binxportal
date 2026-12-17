/**
 * ViewAsClientRow.tsx
 *
 * A slim right-aligned row for an item's staff page (a proposal, an
 * invoice): "View as client" opening the portal preview on that same item.
 * Render it only when the client can see the item at all — never for a
 * draft, which the portal hides.
 *
 * @module apps/binx-web/src/components/portal/PortalPreview/ViewAsClientRow.tsx
 * @author Binx Portal
 */
import ViewAsClientButton from "./ViewAsClientButton";
import styles from "./ViewAsClientRow.module.scss";

interface ViewAsClientRowProps {
  clientId: string;
  /** The item's portal page. */
  to: string;
  /** This staff page — where Exit comes back to. */
  returnTo: string;
  clientName?: string | null;
}

const ViewAsClientRow = ({
  clientId,
  to,
  returnTo,
  clientName,
}: ViewAsClientRowProps) => (
  <div className={styles.row}>
    <span className={styles.hint}>
      See this the way {clientName || "your client"} does
    </span>
    <ViewAsClientButton clientId={clientId} to={to} returnTo={returnTo} />
  </div>
);

export default ViewAsClientRow;
