/**
 * ViewAsClientButton.tsx
 *
 * "View as client": opens a staff preview of this client's portal in a new
 * tab — at `to` (a /portal path) when given, so an item's own page can link
 * straight to how the client sees that item. Previews as the client's
 * primary contact; the preview banner switches contact and screen size.
 * Exit comes back to `returnTo` (default: the client's page).
 *
 * A plain link, so it works from server components with no client JS.
 *
 * @module apps/binx-web/src/components/portal/PortalPreview/ViewAsClientButton.tsx
 * @author Binx Portal
 */
import { Eye } from "lucide-react";
import type { VariantProps } from "class-variance-authority";

import { buttonVariants } from "@/components/ui/button";
import { portalPreviewHref } from "@/lib/portal-preview-links";
import { cn } from "@/lib/utils";

interface ViewAsClientButtonProps extends VariantProps<typeof buttonVariants> {
  clientId: string;
  /** The portal page to open — the portal home when omitted. */
  to?: string;
  returnTo?: string;
  label?: string;
  className?: string;
}

const ViewAsClientButton = ({
  clientId,
  to,
  returnTo,
  label = "View as client",
  variant = "outline",
  size = "sm",
  className,
}: ViewAsClientButtonProps) => (
  <a
    href={portalPreviewHref({ clientId, to, returnTo })}
    target="_blank"
    rel="noopener"
    className={cn(buttonVariants({ variant, size }), className)}
    title="Open the client portal as this client sees it (read-only, new tab)"
  >
    <Eye data-icon="inline-start" aria-hidden="true" />
    {label}
  </a>
);

export default ViewAsClientButton;
