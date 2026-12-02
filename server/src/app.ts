import { SCAN_FEATURE, type EntitlementClaims } from "@fastmapper/core";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Store } from "./store";
import type { TokenSigner } from "./tokens";
import { VisionRefusalError, type VisionProvider } from "./vision/provider";

export interface AppDeps {
  store: Store;
  signer: TokenSigner;
  vision: VisionProvider;
  tokenTtlSeconds?: number;
  now?: () => number; // ms
}

const fieldSpec = z.object({
  name: z.string().regex(/^[A-Za-z_][\w.-]*$/).max(64),
  type: z.string().max(32),
  label: z.string().max(500),
  hint: z.string().max(500).optional(),
  choices: z.array(z.object({ name: z.string().max(128), label: z.string().max(500) })).max(300).optional(),
});

const extractBody = z.object({
  request: z.object({
    formId: z.string().max(128),
    formTitle: z.string().max(300),
    language: z.string().max(64),
    fields: z.array(fieldSpec).min(1).max(80),
    ocrText: z.array(z.string().max(500)).max(400),
    idempotencyKey: z.string().min(8).max(128),
  }),
  image: z.object({
    mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    data: z.string().min(100),
  }),
});

const bearer = (h: string | undefined) => (h?.startsWith("Bearer ") ? h.slice(7).trim() : null);

export function createApp(deps: AppDeps): Hono {
  const { store, signer, vision } = deps;
  const now = deps.now ?? Date.now;
  const ttl = deps.tokenTtlSeconds ?? 24 * 3600;
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  /** Public key so devices can verify entitlement tokens offline. */
  app.get("/v1/keys/entitlements", (c) => c.text(signer.publicKeyPem()));

  /**
   * Exchange an org API key (provisioned per deployment) for a short-lived
   * per-user entitlement token. Replace with SSO / ODK Central login later.
   */
  app.post("/v1/auth/token", async (c) => {
    const key = bearer(c.req.header("authorization"));
    const org = key ? store.orgForApiKey(key) : null;
    if (!org) return c.json({ error: "invalid_api_key" }, 401);
    const body = z.object({ userId: z.string().min(1).max(128) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body" }, 400);

    const nowS = Math.floor(now() / 1000);
    const licensed = org.scanEnabled && org.licensedUntil > nowS;
    const used = store.usedThisPeriod(org.id, now());
    const claims: EntitlementClaims = {
      sub: body.data.userId,
      org: org.id,
      features: licensed ? [SCAN_FEATURE] : [],
      scanQuota: Math.max(0, org.monthlyAllowance - used),
      iat: nowS,
      exp: Math.min(nowS + ttl, licensed ? org.licensedUntil : nowS + ttl),
    };
    return c.json({ token: signer.sign(claims), claims });
  });

  /** Cloud escalation for low-confidence fields. Entitlement + metering enforced here. */
  app.post("/v1/scan/extract", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    const token = bearer(c.req.header("authorization"));
    const claims = token ? signer.verify(token, Math.floor(now() / 1000)) : null;
    if (!claims) return c.json({ error: "invalid_or_expired_token" }, 401);
    if (!claims.features.includes(SCAN_FEATURE)) return c.json({ error: "scan_not_entitled", upgrade: true }, 402);

    // Re-check the org live: licences can be revoked before a token expires.
    const org = store.getOrg(claims.org);
    if (!org || !org.scanEnabled || org.licensedUntil <= Math.floor(now() / 1000)) {
      return c.json({ error: "scan_not_entitled", upgrade: true }, 402);
    }

    const parsed = extractBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body", issues: parsed.error.issues.slice(0, 5) }, 400);
    const { request, image } = parsed.data;

    const usage = store.consumeScan(org, claims.sub, request.idempotencyKey, now());
    if (!usage.allowed) return c.json({ error: "scan_quota_exhausted", usage }, 429);

    try {
      const out = await vision.extract(request as Parameters<VisionProvider["extract"]>[0], image);
      // Drop anything the model returned for fields we didn't ask about.
      const asked = new Set(request.fields.map((f) => f.name));
      const result = Object.fromEntries(Object.entries(out.result).filter(([k]) => asked.has(k)));
      store.settleScan(org.id, request.idempotencyKey, "ok", out.model);
      return c.json({ result, model: out.model, usage: { remaining: usage.remaining, overage: usage.overage, duplicate: usage.duplicate } });
    } catch (e) {
      store.settleScan(org.id, request.idempotencyKey, "failed");
      if (e instanceof VisionRefusalError) return c.json({ error: "vision_declined", message: e.message }, 422);
      console.error("vision provider error", e);
      return c.json({ error: "vision_unavailable" }, 503);
    }
  });

  return app;
}
