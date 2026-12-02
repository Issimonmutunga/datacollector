import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { Store } from "../src/store";
import { TokenSigner } from "../src/tokens";
import type { ScanImage, VisionProvider } from "../src/vision/provider";
import { VisionRefusalError } from "../src/vision/provider";

const NOW = Date.UTC(2026, 11, 2, 12);

class FakeVision implements VisionProvider {
  readonly name = "fake";
  calls = 0;
  mode: "ok" | "refuse" | "error" = "ok";
  async extract(req: { fields: { name: string }[] }, _img: ScanImage) {
    this.calls++;
    if (this.mode === "refuse") throw new VisionRefusalError("declined");
    if (this.mode === "error") throw new Error("boom");
    return { model: "fake-1", result: { dob: { value: "1990-03-12", source_text: "12/03/1990" }, injected: { value: "x", source_text: "x" } } };
  }
}

function setup(opts: { scan?: boolean; allowance?: number; overage?: number } = {}) {
  const store = new Store(":memory:");
  const signer = TokenSigner.fromEnv("");
  const vision = new FakeVision();
  const { org, apiKey } = store.createOrg({
    name: "Test NGO",
    scanEnabled: opts.scan ?? true,
    licensedUntil: Math.floor(NOW / 1000) + 30 * 86400,
    monthlyAllowance: opts.allowance ?? 2,
    overageLimit: opts.overage ?? 1,
  });
  const app = createApp({ store, signer, vision, now: () => NOW });
  return { app, store, vision, org, apiKey };
}

async function token(app: ReturnType<typeof createApp>, apiKey: string) {
  const r = await app.request("/v1/auth/token", { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" }, body: JSON.stringify({ userId: "enum-7" }) });
  return (await r.json()) as { token: string; claims: { features: string[] } };
}

const body = (key: string) =>
  JSON.stringify({
    request: { formId: "hh", formTitle: "Household", language: "en", fields: [{ name: "dob", type: "date", label: "Date of birth" }], ocrText: ["DOB 12/03/1990"], idempotencyKey: key },
    image: { mediaType: "image/jpeg", data: "A".repeat(200) },
  });

const extract = (app: ReturnType<typeof createApp>, tok: string, key: string) =>
  app.request("/v1/scan/extract", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body(key) });

describe("FastMapper API", () => {
  it("rejects unknown API keys and issues entitlement tokens to licensed orgs", async () => {
    const { app, apiKey } = setup();
    const bad = await app.request("/v1/auth/token", { method: "POST", headers: { authorization: "Bearer nope" }, body: "{}" });
    expect(bad.status).toBe(401);
    const t = await token(app, apiKey);
    expect(t.claims.features).toContain("scan_autocomplete");
  });

  it("paywalls cloud scan for orgs without the scan licence (402)", async () => {
    const { app, apiKey, vision } = setup({ scan: false });
    const t = await token(app, apiKey);
    expect(t.claims.features).toEqual([]);
    const r = await extract(app, t.token, "key-00000001");
    expect(r.status).toBe(402);
    expect(vision.calls).toBe(0);
  });

  it("rejects tampered tokens", async () => {
    const { app, apiKey } = setup({ scan: false });
    const t = await token(app, apiKey);
    const [h, , s] = t.token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "x", org: "y", features: ["scan_autocomplete"], iat: 0, exp: 9e9 })).toString("base64url");
    const r = await extract(app, `${h}.${forged}.${s}`, "key-00000001");
    expect(r.status).toBe(401);
  });

  it("extracts, filters unrequested fields, and meters idempotently", async () => {
    const { app, apiKey, store, org } = setup();
    const t = await token(app, apiKey);
    const r1 = await extract(app, t.token, "key-00000001");
    expect(r1.status).toBe(200);
    const j = (await r1.json()) as { result: Record<string, unknown>; usage: { remaining: number } };
    expect(Object.keys(j.result)).toEqual(["dob"]);
    expect(j.usage.remaining).toBe(1);
    // Same idempotency key (flaky-network retry) is not charged twice.
    const r2 = await extract(app, t.token, "key-00000001");
    expect(((await r2.json()) as { usage: { duplicate: boolean } }).usage.duplicate).toBe(true);
    expect(store.usedThisPeriod(org.id, NOW)).toBe(1);
  });

  it("soft-caps: allows overage up to the limit, then 429", async () => {
    const { app, apiKey } = setup({ allowance: 1, overage: 1 });
    const t = await token(app, apiKey);
    expect((await extract(app, t.token, "key-00000001")).status).toBe(200);
    const over = await extract(app, t.token, "key-00000002");
    expect(over.status).toBe(200);
    expect(((await over.json()) as { usage: { overage: boolean } }).usage.overage).toBe(true);
    expect((await extract(app, t.token, "key-00000003")).status).toBe(429);
  });

  it("refunds failed or declined scans", async () => {
    const { app, apiKey, vision, store, org } = setup();
    const t = await token(app, apiKey);
    vision.mode = "error";
    expect((await extract(app, t.token, "key-00000001")).status).toBe(503);
    vision.mode = "refuse";
    expect((await extract(app, t.token, "key-00000002")).status).toBe(422);
    expect(store.usedThisPeriod(org.id, NOW)).toBe(0);
    vision.mode = "ok";
    expect((await extract(app, t.token, "key-00000001")).status).toBe(200); // retry after failure works
  });

  it("revokes immediately when the licence is turned off", async () => {
    const { app, apiKey, store, org } = setup();
    const t = await token(app, apiKey);
    store.updateOrg(org.id, { scanEnabled: false });
    expect((await extract(app, t.token, "key-00000001")).status).toBe(402);
  });
});
