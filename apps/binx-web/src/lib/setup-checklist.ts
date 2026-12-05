/** The cookie that remembers a dismissed dashboard setup checklist. */
export const setupDismissedCookie = (agencyId: string) =>
  `binx_setup_dismissed_${agencyId}`;
