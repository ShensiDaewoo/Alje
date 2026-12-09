// 체인 밖 저장소(node:sqlite, app/.data/app.db). 허가서 칸, 채권의 이름·송장번호, 올린 파일의 해시와 위치, 시간선, 은행 대조.
// 원본 파일은 app/.data/files 에만 두고 체인에는 해시만 올린다.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type VesselRow = {
  key: string; label: string; name: string; synthetic_id: string; flag: string; flag_tier: number; vessel_type: string;
  group_key: string | null; sanction: number; arrivals: string; call_sign: string;
};
export type DebtorRow = { key: string; name: string; company_no: string; synthetic: number };
export type PermitRow = {
  permit_key: string; permit_no: string; permit_no_masked: string; supplier: string; vessel_key: string; total_micro: string;
  fields: string; image_sha: string | null; created_ts: number;
};
export type NoteRow = {
  fp: string; permit_key: string; line: number; supplier: string; debtor_name: string | null; debtor_key: string | null;
  recipient: string; invoice_no: string | null; arrival: number; created_ts: number;
};
export type FileRow = { id: number; fp: string | null; permit_key: string | null; kind: string; name: string; sha256: string; masked: number; mime: string; path: string | null; ts: number };
export type AuditRow = { id: number; ts: number; fp: string | null; subject: string | null; role: string; action: string; label: string; tx: string | null; ok: number; error: string | null };
export type PublicCallRow = { vessel_key: string; arrival: number; departure: number | null; entry_no: string; berth: string; source: string };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vessels (
  key TEXT PRIMARY KEY, label TEXT NOT NULL, name TEXT NOT NULL, synthetic_id TEXT NOT NULL, flag TEXT NOT NULL, flag_tier INTEGER NOT NULL,
  vessel_type TEXT NOT NULL DEFAULT '', group_key TEXT, sanction INTEGER NOT NULL DEFAULT 0, arrivals TEXT NOT NULL DEFAULT '[]', call_sign TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS public_calls (
  vessel_key TEXT NOT NULL, arrival INTEGER NOT NULL, departure INTEGER, entry_no TEXT NOT NULL, berth TEXT NOT NULL, source TEXT NOT NULL,
  PRIMARY KEY (vessel_key, arrival)
);
CREATE TABLE IF NOT EXISTS debtors (key TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, company_no TEXT NOT NULL, synthetic INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS aliases (alias TEXT PRIMARY KEY, debtor_key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS permits (
  permit_key TEXT PRIMARY KEY, permit_no TEXT NOT NULL, permit_no_masked TEXT NOT NULL, supplier TEXT NOT NULL, vessel_key TEXT NOT NULL,
  total_micro TEXT NOT NULL, fields TEXT NOT NULL, image_sha TEXT, created_ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  fp TEXT PRIMARY KEY, permit_key TEXT NOT NULL, line INTEGER NOT NULL, supplier TEXT NOT NULL, debtor_name TEXT, debtor_key TEXT,
  recipient TEXT NOT NULL, invoice_no TEXT, arrival INTEGER NOT NULL, created_ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT, fp TEXT, permit_key TEXT, kind TEXT NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL,
  masked INTEGER NOT NULL DEFAULT 0, mime TEXT NOT NULL DEFAULT 'application/octet-stream', path TEXT, ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, fp TEXT, subject TEXT, role TEXT NOT NULL, action TEXT NOT NULL,
  label TEXT NOT NULL, tx TEXT, ok INTEGER NOT NULL, error TEXT
);
CREATE INDEX IF NOT EXISTS audit_fp ON audit(fp);
CREATE TABLE IF NOT EXISTS bank_statements (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, csv TEXT NOT NULL, result TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS remits (ref_hash TEXT PRIMARY KEY, fp TEXT NOT NULL, row INTEGER, statement_id INTEGER, tx TEXT, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notice_sent (id TEXT PRIMARY KEY, sent_on TEXT NOT NULL, role TEXT NOT NULL, ts INTEGER NOT NULL);
`;

export class Store {
  readonly db: DatabaseSync;
  readonly filesDir: string;
  /** 다른 모듈이 만든 표도 원장이 새로 시작될 때 비우게 한다(예: review.ts) */
  readonly wipeHooks: (() => void)[] = [];
  constructor(readonly dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.filesDir = join(dataDir, 'files');
    mkdirSync(this.filesDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'app.db'));
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  close() { this.db.close(); }

  /** 원장이 새로 시작되면 체인 밖 기록도 비운다(키는 남긴다) */
  wipe() {
    for (const t of ['meta', 'vessels', 'public_calls', 'debtors', 'aliases', 'permits', 'notes', 'files', 'audit', 'bank_statements', 'remits', 'notice_sent']) {
      this.db.exec(`DELETE FROM ${t};`);
    }
    for (const h of this.wipeHooks) h();
    rmSync(this.filesDir, { recursive: true, force: true });
    mkdirSync(this.filesDir, { recursive: true });
  }

  getMeta(k: string): string | null {
    const r = this.db.prepare('SELECT v FROM meta WHERE k = ?').get(k) as { v: string } | undefined;
    return r?.v ?? null;
  }
  setMeta(k: string, v: string) { this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v); }

  // ── 배 ──
  upsertVessel(v: VesselRow) {
    this.db.prepare(`INSERT INTO vessels (key, label, name, synthetic_id, flag, flag_tier, vessel_type, group_key, sanction, arrivals, call_sign)
      VALUES (:key, :label, :name, :synthetic_id, :flag, :flag_tier, :vessel_type, :group_key, :sanction, :arrivals, :call_sign)
      ON CONFLICT(key) DO UPDATE SET label=excluded.label, name=excluded.name, flag=excluded.flag, flag_tier=excluded.flag_tier,
        vessel_type=excluded.vessel_type, group_key=excluded.group_key, sanction=excluded.sanction, arrivals=excluded.arrivals, call_sign=excluded.call_sign`)
      .run(v as unknown as Record<string, string | number | null>);
  }
  vessels(): VesselRow[] { return this.db.prepare('SELECT * FROM vessels ORDER BY label').all() as unknown as VesselRow[]; }
  vessel(key: string): VesselRow | undefined { return this.db.prepare('SELECT * FROM vessels WHERE key = ?').get(key) as unknown as VesselRow | undefined; }
  vesselByAny(q: string): VesselRow | undefined {
    const s = q.trim();
    return this.db.prepare('SELECT * FROM vessels WHERE key = ? OR label = ? OR name = ? OR synthetic_id = ? OR call_sign = ?')
      .get(s, s, s, s, s) as unknown as VesselRow | undefined;
  }

  upsertPublicCall(c: PublicCallRow) {
    this.db.prepare(`INSERT INTO public_calls (vessel_key, arrival, departure, entry_no, berth, source) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(vessel_key, arrival) DO UPDATE SET departure = excluded.departure, entry_no = excluded.entry_no, berth = excluded.berth`)
      .run(c.vessel_key, c.arrival, c.departure, c.entry_no, c.berth, c.source);
  }
  publicCalls(vesselKey: string): PublicCallRow[] {
    return this.db.prepare('SELECT * FROM public_calls WHERE vessel_key = ? ORDER BY arrival').all(vesselKey) as unknown as PublicCallRow[];
  }

  // ── 채무자 ──
  upsertDebtor(d: DebtorRow) {
    this.db.prepare(`INSERT INTO debtors (key, name, company_no, synthetic) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET name = excluded.name, company_no = excluded.company_no`).run(d.key, d.name, d.company_no, d.synthetic);
  }
  debtors(): DebtorRow[] { return this.db.prepare('SELECT * FROM debtors ORDER BY name').all() as unknown as DebtorRow[]; }
  debtor(key: string): DebtorRow | undefined { return this.db.prepare('SELECT * FROM debtors WHERE key = ?').get(key) as unknown as DebtorRow | undefined; }
  debtorByName(name: string): DebtorRow | undefined {
    const n = normName(name);
    const direct = this.debtors().find((d) => normName(d.name) === n);
    if (direct) return direct;
    const a = this.db.prepare('SELECT debtor_key FROM aliases WHERE alias = ?').get(n) as { debtor_key: string } | undefined;
    return a ? this.debtor(a.debtor_key) : undefined;
  }
  addAlias(alias: string, debtorKey: string) {
    this.db.prepare('INSERT INTO aliases (alias, debtor_key) VALUES (?, ?) ON CONFLICT(alias) DO UPDATE SET debtor_key = excluded.debtor_key').run(normName(alias), debtorKey);
  }
  aliases(): { alias: string; debtor_key: string }[] { return this.db.prepare('SELECT * FROM aliases').all() as unknown as { alias: string; debtor_key: string }[]; }

  // ── 허가 ──
  upsertPermit(p: PermitRow) {
    this.db.prepare(`INSERT INTO permits (permit_key, permit_no, permit_no_masked, supplier, vessel_key, total_micro, fields, image_sha, created_ts)
      VALUES (:permit_key, :permit_no, :permit_no_masked, :supplier, :vessel_key, :total_micro, :fields, :image_sha, :created_ts)
      ON CONFLICT(permit_key) DO UPDATE SET fields = excluded.fields, image_sha = COALESCE(excluded.image_sha, permits.image_sha),
        total_micro = excluded.total_micro, supplier = excluded.supplier`)
      .run(p as unknown as Record<string, string | number | null>);
  }
  permit(key: string): PermitRow | undefined { return this.db.prepare('SELECT * FROM permits WHERE permit_key = ?').get(key) as unknown as PermitRow | undefined; }
  permits(supplier?: string): PermitRow[] {
    return (supplier
      ? this.db.prepare('SELECT * FROM permits WHERE supplier = ? ORDER BY created_ts').all(supplier)
      : this.db.prepare('SELECT * FROM permits ORDER BY created_ts').all()) as unknown as PermitRow[];
  }

  // ── 채권 ──
  upsertNote(n: NoteRow) {
    this.db.prepare(`INSERT INTO notes (fp, permit_key, line, supplier, debtor_name, debtor_key, recipient, invoice_no, arrival, created_ts)
      VALUES (:fp, :permit_key, :line, :supplier, :debtor_name, :debtor_key, :recipient, :invoice_no, :arrival, :created_ts)
      ON CONFLICT(fp) DO UPDATE SET debtor_name = excluded.debtor_name, debtor_key = excluded.debtor_key, recipient = excluded.recipient,
        invoice_no = excluded.invoice_no`)
      .run(n as unknown as Record<string, string | number | null>);
  }
  note(fp: string): NoteRow | undefined { return this.db.prepare('SELECT * FROM notes WHERE fp = ?').get(fp) as unknown as NoteRow | undefined; }
  notes(): NoteRow[] { return this.db.prepare('SELECT * FROM notes').all() as unknown as NoteRow[]; }
  linesOf(permitKey: string): number[] {
    return (this.db.prepare('SELECT line FROM notes WHERE permit_key = ?').all(permitKey) as { line: number }[]).map((r) => r.line);
  }

  // ── 파일 ──
  addFile(f: Omit<FileRow, 'id'>): number {
    const r = this.db.prepare(`INSERT INTO files (fp, permit_key, kind, name, sha256, masked, mime, path, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(f.fp, f.permit_key, f.kind, f.name, f.sha256, f.masked, f.mime, f.path, f.ts);
    return Number(r.lastInsertRowid);
  }
  filesOf(fp: string, permitKey?: string): FileRow[] {
    return this.db.prepare('SELECT * FROM files WHERE fp = ? OR (permit_key IS NOT NULL AND permit_key = ?) ORDER BY ts, id')
      .all(fp, permitKey ?? '') as unknown as FileRow[];
  }
  fileBySha(sha: string): FileRow | undefined {
    return this.db.prepare('SELECT * FROM files WHERE sha256 = ? AND path IS NOT NULL ORDER BY id DESC').get(sha) as unknown as FileRow | undefined;
  }

  // ── 시간선 ──
  audit(a: Omit<AuditRow, 'id'>) {
    this.db.prepare('INSERT INTO audit (ts, fp, subject, role, action, label, tx, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(a.ts, a.fp, a.subject, a.role, a.action, a.label, a.tx, a.ok, a.error);
  }
  auditOf(fp: string): AuditRow[] { return this.db.prepare('SELECT * FROM audit WHERE fp = ? ORDER BY id').all(fp) as unknown as AuditRow[]; }
  recentAudit(limit = 50): AuditRow[] { return this.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?').all(limit) as unknown as AuditRow[]; }

  // ── 은행 ──
  addStatement(csv: string, result: unknown, ts: number): number {
    const r = this.db.prepare('INSERT INTO bank_statements (ts, csv, result) VALUES (?, ?, ?)').run(ts, csv, JSON.stringify(result));
    return Number(r.lastInsertRowid);
  }
  remit(refHash: string): { ref_hash: string; fp: string; tx: string | null } | undefined {
    return this.db.prepare('SELECT * FROM remits WHERE ref_hash = ?').get(refHash) as { ref_hash: string; fp: string; tx: string | null } | undefined;
  }
  addRemit(refHash: string, fp: string, row: number | null, tx: string | null, ts: number) {
    this.db.prepare('INSERT OR REPLACE INTO remits (ref_hash, fp, row, statement_id, tx, ts) VALUES (?, ?, ?, NULL, ?, ?)').run(refHash, fp, row, tx, ts);
  }
}

/** 이름 비교용(tools/reconcile.py 의 norm 과 같다): 공백·마침표·쉼표·괄호를 빼고 대소문자를 가리지 않는다 */
export const normName = (s: string) => (s ?? '').replace(/[\s.,()]/g, '').toLowerCase();
