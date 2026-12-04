import type { NextConfig } from "next";

// Security headers on every response (security review, 3 Dec 2026).
//
// - Framing is refused (X-Frame-Options, and CSP frame-ancestors for newer
//   browsers). Otherwise another site could load a page here in an invisible
//   frame and trick a signed-in user into clicking, e.g. "Allow" on the
//   Claude-access consent page or a button on the users page. Nothing frames
//   the app's own pages.
// - The full Content-Security-Policy (with frame-ancestors) is set for pages
//   in proxy.ts, because it needs a fresh nonce per request. Responses that
//   aren't pages (API, feed XML) are covered by X-Frame-Options here.
// - nosniff: responses are read as the content type they declare.
// - Referrer-Policy: other sites see only the origin, never a path with a
//   token in it (/invite/accept?token=…, /mcc/accept?token=…).
// - Permissions-Policy: switches off browser features the app doesn't use.
//   The clipboard (copy buttons) is left alone.
// HSTS is already sent by Vercel.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  // Don't advertise the framework (X-Powered-By: Next.js).
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
