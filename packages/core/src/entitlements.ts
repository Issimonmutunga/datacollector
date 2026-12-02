/**
 * Entitlement model for the paywalled "scan to autocomplete" feature.
 *
 * The server is the source of truth. It issues a short-lived signed token
 * (Ed25519, compact JWS-like `header.payload.signature`, base64url). The app
 * caches it and allows on-device scanning while it is valid or within the
 * offline grace window; every cloud escalation is re-checked server-side.
 */

export const SCAN_FEATURE = "scan_autocomplete" as const;

export interface EntitlementClaims {
  sub: string; // user id
  org: string; // org id
  features: string[];
  /** Cloud scans remaining in the org's pool at issue time (informational). */
  scanQuota?: number;
  iat: number; // seconds
  exp: number; // seconds
}

export const OFFLINE_GRACE_SECONDS = 14 * 24 * 3600;

function b64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  if (typeof atob === "function") {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  // Node fallback
  return (globalThis as unknown as { Buffer: { from(s: string, e: string): { toString(e: string): string } } }).Buffer.from(b64, "base64").toString("utf8");
}

/** Decode claims WITHOUT verifying the signature (client-side display/gating only). */
export function decodeEntitlementToken(token: string): EntitlementClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(b64urlDecode(parts[1]!)) as EntitlementClaims;
    return typeof claims.exp === "number" && Array.isArray(claims.features) ? claims : null;
  } catch {
    return null;
  }
}

export type ScanAccess =
  | { allowed: true; mode: "online" | "grace"; claims: EntitlementClaims }
  | { allowed: false; reason: "no-token" | "not-entitled" | "expired" };

/**
 * Client-side gate. `nowSeconds` is the device clock; grace prevents a field
 * team losing the feature mid-survey because they've been offline for days.
 */
export function scanAccess(token: string | null | undefined, nowSeconds = Math.floor(Date.now() / 1000)): ScanAccess {
  if (!token) return { allowed: false, reason: "no-token" };
  const claims = decodeEntitlementToken(token);
  if (!claims) return { allowed: false, reason: "no-token" };
  if (!claims.features.includes(SCAN_FEATURE)) return { allowed: false, reason: "not-entitled" };
  if (nowSeconds <= claims.exp) return { allowed: true, mode: "online", claims };
  if (nowSeconds <= claims.exp + OFFLINE_GRACE_SECONDS) return { allowed: true, mode: "grace", claims };
  return { allowed: false, reason: "expired" };
}
