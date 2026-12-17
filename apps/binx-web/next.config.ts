import type { NextConfig } from "next";

// Baseline security headers on every response. Deliberately no script CSP
// yet: a nonce-based one needs Sentry/Next inline-script work and its own
// testing pass. `frame-ancestors` is safe today because nothing frames this app.
export const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

export const previewFrameHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Onboarding used to be five steps; old bookmarks and emails go to the one left.
  async redirects() {
    return ["one", "three", "four", "five"].map((step) => ({
      source: `/onboarding/${step}`,
      destination: "/onboarding/two",
      permanent: false,
    }));
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // A staff "View portal as client" preview shows the portal at phone /
      // tablet width in a same-origin iframe (app/(portal-preview)/portal/
      // preview). Only requests carrying the httpOnly preview cookie may be
      // framed, and only by this site; every real client's portal page keeps
      // DENY. Later entries override earlier ones for the same header key.
      {
        source: "/portal/:path*",
        has: [{ type: "cookie", key: "binx_portal_preview" }],
        headers: previewFrameHeaders,
      },
      {
        source: "/portal",
        has: [{ type: "cookie", key: "binx_portal_preview" }],
        headers: previewFrameHeaders,
      },
    ];
  },
  // Emits `.next/standalone` — only the node_modules actually used, traced
  // per-route — instead of shipping the whole workspace. That's what the
  // production Dockerfile copies into the final image; see apps/binx-web/Dockerfile.
  output: "standalone",
  reactCompiler: true,
  images: {
    // Explicit rather than relying on next/image's defaults — makes AVIF/WebP
    // negotiation for the marketing hero images (public/marketing/*.webp) a
    // deliberate choice, not an implicit one.
    formats: ["image/avif", "image/webp"],
  },
  experimental: {
    // Policy for `next upgrade --agent` and the dev/build upgrade reminders:
    // only nag when the installed version has a published security advisory.
    agentUpgrade: "security",
    // Run the React Compiler (`reactCompiler` above) as Turbopack's native
    // Rust port instead of the Babel plugin — same output, less build/dev
    // compile time and memory. Experimental: to roll back, delete this line
    // (babel-plugin-react-compiler stays installed for exactly that reason).
    turbopackRustReactCompiler: true,
    // Leave `turbopackLazyDynamicImports` off: in dev its lazy-compilation
    // proxy chunk for lib/sentry-sdk-client.ts 404s ("Failed to load chunk"),
    // so the lazily-loaded Sentry SDK never arrives.
    serverActions: {
      // Uploads (canvas images, task files, message attachments) go through
      // server actions as multipart FormData. Next caps action bodies at 1MB
      // by default; binx-api itself rejects anything over 25MiB with a
      // friendly 413, so give the action enough room to let that be the
      // error the user sees.
      bodySizeLimit: "30mb",
    },
  },
};

export default nextConfig;
