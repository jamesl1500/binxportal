/**
 * founding.ts - the founding studio offer: /founding-studios, its homepage
 * band and its sitemap entry. Set `open` to false once the places are gone
 * and all three disappear.
 *
 * To honour it: once a studio has signed up, open their agency in the admin
 * console and grant a Starter trial of `trialDays` days. It needs no card
 * and drops back to Free when it ends.
 *
 * @module apps/binx-web/src/lib/founding.ts
 */
import { SITE } from "@/lib/site";

export const FOUNDING_PATH = "/founding-studios";

export const FOUNDING = {
  open: true,
  places: 10,
  months: 6,
  /** Must not exceed the admin trial tool's limit (binx-api TrialGrant.days). */
  trialDays: 183,
} as const;

const SUBJECT = "Founding studio";
const BODY = `Hi,

We'd like to be a founding studio.

Studio name and website:
How many of us there are:
What we design:
How clients approve work today:
`;

export const FOUNDING_MAILTO = `mailto:${SITE.email}?subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(BODY)}`;
