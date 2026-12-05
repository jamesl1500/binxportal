/**
 * attribution.ts
 *
 * "How did this visitor find us?", kept in memory only: nothing is written to
 * the browser. `document.referrer` survives client-side navigation, and the
 * marketing header notes the campaign tag on the page they landed on before
 * they click through to signup.
 *
 * @module apps/binx-web/src/lib/attribution.ts
 */
let landingSource: string | null = null;

function readSource(): string | null {
  const tagged = new URLSearchParams(window.location.search).get("utm_source");
  if (tagged) return tagged;
  try {
    const host = new URL(document.referrer).hostname.replace(/^www\./, "");
    return host === window.location.hostname.replace(/^www\./, "") ? null : host;
  } catch {
    return null;
  }
}

/** Records the first source seen in this page session, and returns it. */
export function captureSignupSource(): string | undefined {
  landingSource ??= readSource();
  return landingSource ?? undefined;
}
