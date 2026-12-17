import { describe, expect, it } from "vitest";

import nextConfig, { previewFrameHeaders, securityHeaders } from "../../next.config";

describe("next.config security headers", () => {
  it("applies the baseline headers to every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules[0]).toEqual({ source: "/:path*", headers: securityHeaders });
  });

  it("lets only a staff portal preview be framed, and only by this site", async () => {
    const rules = await nextConfig.headers!();
    const framed = rules.slice(1);
    // Nothing else relaxes the baseline.
    expect(framed.map((r) => r.source).sort()).toEqual(["/portal", "/portal/:path*"]);
    for (const rule of framed) {
      expect(rule.has).toEqual([{ type: "cookie", key: "binx_portal_preview" }]);
      expect(rule.headers).toBe(previewFrameHeaders);
    }
    const h = Object.fromEntries(previewFrameHeaders.map(({ key, value }) => [key, value]));
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'self'");
    expect(h["Content-Security-Policy"]).not.toContain("*");
  });

  it("sets HSTS, nosniff, anti-framing, referrer and permissions policies", () => {
    const h = Object.fromEntries(securityHeaders.map(({ key, value }) => [key, value]));
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d{8,}/);
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).toContain("object-src 'none'");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toContain("camera=()");
  });

  it("does not advertise the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
