import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

/**
 * Orgs, API keys and scan metering on SQLite (node:sqlite, zero deps).
 * Swap for Postgres when multi-instance; the transaction shape stays the same.
 *
 * Billing model (docs/RESEARCH.md §5): an org has a pooled monthly cloud-scan
 * allowance and a SOFT cap — scans past the allowance are allowed up to an
 * overage limit and recorded for billing, so a field team is never blocked
 * mid-survey.
 */

export interface Org {
  id: string;
  name: string;
  scanEnabled: boolean;
  licensedUntil: number; // epoch seconds
  monthlyAllowance: number;
  overageLimit: number;
}

export interface ConsumeResult {
  allowed: boolean;
  duplicate: boolean;
  overage: boolean;
  usedThisPeriod: number;
  remaining: number;
}

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
export const periodOf = (epochMs: number) => new Date(epochMs).toISOString().slice(0, 7); // YYYY-MM

export class Store {
  readonly db: DatabaseSync;

  constructor(path = process.env.FASTMAPPER_DB ?? "fastmapper.db") {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS orgs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        scan_enabled INTEGER NOT NULL DEFAULT 0,
        licensed_until INTEGER NOT NULL DEFAULT 0,
        monthly_allowance INTEGER NOT NULL DEFAULT 0,
        overage_limit INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS api_keys (
        key_hash TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES orgs(id),
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scan_events (
        idempotency_key TEXT NOT NULL,
        org_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        period TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', -- pending | ok | failed
        overage INTEGER NOT NULL DEFAULT 0,
        model TEXT,
        PRIMARY KEY (org_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS scan_events_period ON scan_events(org_id, period, status);
    `);
  }

  createOrg(input: Omit<Org, "id"> & { id?: string }): { org: Org; apiKey: string } {
    const org: Org = { id: input.id ?? randomUUID(), ...input };
    this.db
      .prepare("INSERT INTO orgs (id, name, scan_enabled, licensed_until, monthly_allowance, overage_limit) VALUES (?, ?, ?, ?, ?, ?)")
      .run(org.id, org.name, org.scanEnabled ? 1 : 0, org.licensedUntil, org.monthlyAllowance, org.overageLimit);
    const apiKey = `fm_${randomBytes(24).toString("base64url")}`;
    this.db.prepare("INSERT INTO api_keys (key_hash, org_id, created_at) VALUES (?, ?, ?)").run(hashKey(apiKey), org.id, Date.now());
    return { org, apiKey };
  }

  updateOrg(id: string, patch: Partial<Omit<Org, "id">>): void {
    const cur = this.getOrg(id);
    if (!cur) throw new Error(`org ${id} not found`);
    const o = { ...cur, ...patch };
    this.db
      .prepare("UPDATE orgs SET name=?, scan_enabled=?, licensed_until=?, monthly_allowance=?, overage_limit=? WHERE id=?")
      .run(o.name, o.scanEnabled ? 1 : 0, o.licensedUntil, o.monthlyAllowance, o.overageLimit, id);
  }

  getOrg(id: string): Org | null {
    const r = this.db.prepare("SELECT * FROM orgs WHERE id = ?").get(id) as Record<string, number | string> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      name: String(r.name),
      scanEnabled: r.scan_enabled === 1,
      licensedUntil: Number(r.licensed_until),
      monthlyAllowance: Number(r.monthly_allowance),
      overageLimit: Number(r.overage_limit),
    };
  }

  orgForApiKey(apiKey: string): Org | null {
    const r = this.db.prepare("SELECT org_id FROM api_keys WHERE key_hash = ?").get(hashKey(apiKey)) as { org_id: string } | undefined;
    return r ? this.getOrg(r.org_id) : null;
  }

  usedThisPeriod(orgId: string, nowMs = Date.now()): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM scan_events WHERE org_id = ? AND period = ? AND status != 'failed'")
      .get(orgId, periodOf(nowMs)) as { n: number };
    return Number(r.n);
  }

  /**
   * Atomically reserve one cloud scan. Idempotent per (org, key): a retried
   * upload from a flaky 2G connection is never charged twice.
   */
  consumeScan(org: Org, userId: string, idempotencyKey: string, nowMs = Date.now()): ConsumeResult {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare("SELECT status, overage FROM scan_events WHERE org_id = ? AND idempotency_key = ?")
        .get(org.id, idempotencyKey) as { status: string; overage: number } | undefined;
      const used = this.usedThisPeriod(org.id, nowMs);
      const cap = org.monthlyAllowance + org.overageLimit;
      if (existing && existing.status !== "failed") {
        this.db.exec("COMMIT");
        return { allowed: true, duplicate: true, overage: existing.overage === 1, usedThisPeriod: used, remaining: Math.max(0, org.monthlyAllowance - used) };
      }
      if (used >= cap) {
        this.db.exec("COMMIT");
        return { allowed: false, duplicate: false, overage: true, usedThisPeriod: used, remaining: 0 };
      }
      const overage = used >= org.monthlyAllowance;
      this.db
        .prepare(
          `INSERT INTO scan_events (idempotency_key, org_id, user_id, period, created_at, status, overage)
           VALUES (?, ?, ?, ?, ?, 'pending', ?)
           ON CONFLICT(org_id, idempotency_key) DO UPDATE SET status='pending', created_at=excluded.created_at, overage=excluded.overage`,
        )
        .run(idempotencyKey, org.id, userId, periodOf(nowMs), nowMs, overage ? 1 : 0);
      this.db.exec("COMMIT");
      return { allowed: true, duplicate: false, overage, usedThisPeriod: used + 1, remaining: Math.max(0, org.monthlyAllowance - used - 1) };
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Mark a reserved scan as delivered (billable) or failed (refunded). */
  settleScan(orgId: string, idempotencyKey: string, status: "ok" | "failed", model?: string): void {
    this.db.prepare("UPDATE scan_events SET status = ?, model = ? WHERE org_id = ? AND idempotency_key = ?").run(status, model ?? null, orgId, idempotencyKey);
  }

  close(): void {
    this.db.close();
  }
}
