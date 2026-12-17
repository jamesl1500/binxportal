/**
 * PortalPreviewFrame.tsx
 *
 * The device frame of a "View portal as client" preview (see
 * app/(portal-preview)/portal/preview/page.tsx): the preview banner, and the
 * portal in an iframe at a tablet's or phone's width. The frame is same
 * origin, so the banner reads the page it's on straight from it — switching
 * contact or size keeps the client's place.
 *
 * @module apps/binx-web/src/components/portal/PortalPreview/PortalPreviewFrame.tsx
 * @author Binx Portal
 */
"use client";

import { useRef } from "react";

import { DEVICE_WIDTHS, safePortalPath } from "@/lib/portal-preview-links";

import PortalPreviewBanner, { PLAY_TOUR_MESSAGE } from "./PortalPreviewBanner";
import type { PortalPreviewValue } from "./PortalPreviewProvider";
import styles from "./PortalPreviewFrame.module.scss";

interface PortalPreviewFrameProps {
  device: "tablet" | "phone";
  initialPath: string;
  preview: PortalPreviewValue;
}

const PortalPreviewFrame = ({
  device,
  initialPath,
  preview,
}: PortalPreviewFrameProps) => {
  const frameRef = useRef<HTMLIFrameElement>(null);

  const framedPath = () => {
    try {
      const location = frameRef.current?.contentWindow?.location;
      if (location) return safePortalPath(`${location.pathname}${location.search}`);
    } catch {
      // Not readable (mid-navigation) — fall back to where it started.
    }
    return initialPath;
  };

  const playTour = () => {
    frameRef.current?.contentWindow?.postMessage(
      PLAY_TOUR_MESSAGE,
      window.location.origin,
    );
  };

  const width = DEVICE_WIDTHS[device];

  return (
    <div className={styles.page}>
      <PortalPreviewBanner
        preview={preview}
        mode="frame"
        device={device}
        getPath={framedPath}
        onPlayTour={playTour}
      />
      <div className={styles.stage}>
        <div
          className={styles.device}
          data-device={device}
          style={{ "--device-width": `${width}px` } as React.CSSProperties}
        >
          <iframe
            ref={frameRef}
            className={styles.frame}
            src={initialPath}
            title={`${preview.clientName}'s portal at ${device} size`}
          />
        </div>
        <p className={styles.caption}>
          {device === "phone" ? "Phone" : "Tablet"} · {width}px wide
        </p>
      </div>
    </div>
  );
};

export default PortalPreviewFrame;
