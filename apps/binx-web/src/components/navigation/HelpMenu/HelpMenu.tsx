/**
 * HelpMenu.tsx
 *
 * The app header's "?" button: a small menu with visible labels for the two
 * things it can do — replay the guided tour, or share product feedback.
 * They used to be two bare icons side by side (a question mark and a speech
 * bubble), which a newcomer couldn't tell apart from help docs or messages,
 * especially on a phone.
 *
 * @module apps/binx-web/src/components/navigation/HelpMenu/HelpMenu.tsx
 * @author Binx Portal
 */
"use client";

import { Menu } from "@base-ui/react/menu";
import { CircleHelp, Compass, MessageSquareHeart } from "lucide-react";

import { useOptionalFeedback } from "@/components/feedback/FeedbackProvider/FeedbackProvider";
import { useTutorial } from "@/components/tutorial/TutorialProvider/TutorialProvider";

import styles from "./HelpMenu.module.scss";

const HelpMenu = () => {
  const { openTour } = useTutorial();
  const feedback = useOptionalFeedback();

  return (
    <Menu.Root>
      <Menu.Trigger className={styles.trigger} aria-label="Help" title="Help">
        <CircleHelp className={styles.icon} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={styles.positioner} sideOffset={8} align="end">
          <Menu.Popup className={styles.popup}>
            <Menu.Item className={styles.item} onClick={openTour}>
              <Compass className={styles.itemIcon} aria-hidden="true" />
              <span className={styles.itemText}>
                <span className={styles.itemLabel}>Guided tour</span>
                <span className={styles.itemHint}>See where everything is</span>
              </span>
            </Menu.Item>
            {feedback && (
              <Menu.Item className={styles.item} onClick={() => feedback.openFeedback()}>
                <MessageSquareHeart className={styles.itemIcon} aria-hidden="true" />
                <span className={styles.itemText}>
                  <span className={styles.itemLabel}>Share feedback</span>
                  <span className={styles.itemHint}>Tell us what to fix or build next</span>
                </span>
              </Menu.Item>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
};

export default HelpMenu;
