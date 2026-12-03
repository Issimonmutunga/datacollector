import { HistoryStore, type FormSchema, type HistorySnapshot, type RecordValues } from "@fastmapper/core";
import * as SQLite from "expo-sqlite";

/**
 * Offline-first local store. Submissions move draft → final → sent; the
 * outbox is simply `status = 'final'`. Scan provenance is kept per record
 * for supervisor audit.
 */

export type SubmissionStatus = "draft" | "final" | "sent";

export interface Submission {
  id: string; // uuid:...
  formId: string;
  values: RecordValues;
  status: SubmissionStatus;
  createdAt: number;
  provenance: Record<string, { source: string; confidence: number; confirmed: boolean }>;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function db(): Promise<SQLite.SQLiteDatabase> {
  dbPromise ??= (async () => {
    const d = await SQLite.openDatabaseAsync("fastmapper.db");
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS forms (id TEXT PRIMARY KEY, json TEXT NOT NULL, imported_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS submissions (
        id TEXT PRIMARY KEY, form_id TEXT NOT NULL, values_json TEXT NOT NULL,
        status TEXT NOT NULL, created_at INTEGER NOT NULL, provenance_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS submissions_status ON submissions(status);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    return d;
  })();
  return dbPromise;
}

export async function saveForm(form: FormSchema): Promise<void> {
  await (await db()).runAsync("INSERT OR REPLACE INTO forms (id, json, imported_at) VALUES (?, ?, ?)", form.id, JSON.stringify(form), Date.now());
}

export async function listForms(): Promise<FormSchema[]> {
  const rows = await (await db()).getAllAsync<{ json: string }>("SELECT json FROM forms ORDER BY imported_at DESC");
  return rows.map((r) => JSON.parse(r.json) as FormSchema);
}

export async function saveSubmission(s: Submission): Promise<void> {
  await (await db()).runAsync(
    "INSERT OR REPLACE INTO submissions (id, form_id, values_json, status, created_at, provenance_json) VALUES (?, ?, ?, ?, ?, ?)",
    s.id, s.formId, JSON.stringify(s.values), s.status, s.createdAt, JSON.stringify(s.provenance),
  );
}

export async function submissionsByStatus(status: SubmissionStatus): Promise<Submission[]> {
  const rows = await (await db()).getAllAsync<{ id: string; form_id: string; values_json: string; status: SubmissionStatus; created_at: number; provenance_json: string }>(
    "SELECT * FROM submissions WHERE status = ? ORDER BY created_at",
    status,
  );
  return rows.map((r) => ({ id: r.id, formId: r.form_id, values: JSON.parse(r.values_json), status: r.status, createdAt: r.created_at, provenance: JSON.parse(r.provenance_json) }));
}

export async function setSubmissionStatus(id: string, status: SubmissionStatus): Promise<void> {
  await (await db()).runAsync("UPDATE submissions SET status = ? WHERE id = ?", status, id);
}

export async function kvGet(key: string): Promise<string | null> {
  const r = await (await db()).getFirstAsync<{ value: string }>("SELECT value FROM kv WHERE key = ?", key);
  return r?.value ?? null;
}

export async function kvSet(key: string, value: string): Promise<void> {
  await (await db()).runAsync("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)", key, value);
}

export async function loadHistory(): Promise<HistoryStore> {
  const raw = await kvGet("history");
  return raw ? HistoryStore.fromJSON(JSON.parse(raw) as HistorySnapshot) : new HistoryStore();
}

export async function persistHistory(h: HistoryStore): Promise<void> {
  await kvSet("history", JSON.stringify(h.toJSON()));
}

export async function submissionsForForm(formId: string, statuses: SubmissionStatus[]): Promise<Submission[]> {
  if (!statuses.length) return [];
  const rows = await (await db()).getAllAsync<{ id: string; form_id: string; values_json: string; status: SubmissionStatus; created_at: number; provenance_json: string }>(
    `SELECT * FROM submissions WHERE form_id = ? AND status IN (${statuses.map(() => "?").join(",")}) ORDER BY created_at`,
    formId,
    ...statuses,
  );
  return rows.map((r) => ({ id: r.id, formId: r.form_id, values: JSON.parse(r.values_json), status: r.status, createdAt: r.created_at, provenance: JSON.parse(r.provenance_json) }));
}
