/**
 * HeroStage.tsx
 *
 * The homepage's product shot: a client reviewing logo options in a browser
 * frame, tilted back in perspective, that settles flat as the visitor
 * scrolls (a CSS scroll-driven animation), with three "it just happened"
 * toasts popping in around it and then gently floating: a design approved, a
 * proposal signed, a deposit paid.
 *
 * Server component: all motion is CSS, so there's nothing to hydrate. Under
 * `prefers-reduced-motion` it renders as a flat, still composition.
 *
 * @module apps/binx-web/src/components/marketing/HeroStage/HeroStage.tsx
 */
import Image from "next/image";
import { BadgeCheck, CircleDollarSign, FileSignature } from "lucide-react";

import styles from "./HeroStage.module.scss";

const TOASTS = [
  {
    icon: BadgeCheck,
    title: "Direction C approved",
    detail: "Logo directions · version 1",
    position: "topLeft",
  },
  {
    icon: CircleDollarSign,
    title: "Deposit paid",
    detail: "INV-0042 · $1,440.00",
    position: "right",
  },
  {
    icon: FileSignature,
    title: "Proposal signed",
    detail: "Fjord & Field · Brand refresh",
    position: "bottomLeft",
  },
] as const;

const HeroStage = () => (
  <div className={styles.stage}>
    <div className={styles.tilt}>
      <figure className={styles.frame}>
        <div className={styles.chrome} aria-hidden="true">
          <span />
          <span />
          <span />
          <span className={styles.address}>app.binxportal.com/portal</span>
        </div>
        <Image
          src="/marketing/approvals.webp"
          alt="A client reviewing a column of logo directions in their portal, with Approve all and Request changes."
          width={1600}
          height={1138}
          // Partly in view on desktop, below the fold on phones: fetched right
          // away, without a preload competing with fonts/CSS for bandwidth.
          loading="eager"
          sizes="(min-width: 1100px) 64rem, 94vw"
          className={styles.shot}
        />
      </figure>
    </div>

    {TOASTS.map(({ icon: Icon, title, detail, position }, i) => (
      // Outer element plays the one-off pop-in; inner one floats forever.
      // Split so the two transforms don't fight over one property.
      <div
        key={title}
        className={`${styles.toastSlot} ${styles[position]}`}
        style={{ "--i": i } as React.CSSProperties}
        aria-hidden="true"
      >
        <div className={styles.toast}>
          <span className={styles.toastIcon}>
            <Icon />
          </span>
          <span className={styles.toastText}>
            <strong>{title}</strong>
            <span>{detail}</span>
          </span>
        </div>
      </div>
    ))}
  </div>
);

export default HeroStage;
