// 서버(app/server, 포트 8787)에 붙는 구현. 개발 때는 Vite가 /api 를 서버로 넘긴다.
import {
  ApiFailure,
  type Api, type ApiError, type BankApplyResult, type BankStatementResult, type DebtorX, type HealthX, type MatchProposal,
  type MemberOp, type NoteActionPath, type NoteDetail, type NoteInput, type NoteQuery, type NoteX, type ParamItem,
  type PermitInput, type PermitResult, type PoolMoveKind, type PoolView, type Quote, type QuoteQuery, type RoleX, type TxResult,
  type VesselX, type PermitCheckResult, type ReviewInput, type ReviewMetrics, type SupplementInput, type WalletMember,
} from './types';
import type { DemoScene } from './types';
import { localQuote } from './quoteLocal';

const BASE = '/api';

function unreachable(path: string, detail: string): ApiError {
  return {
    code: 'ServerUnreachable',
    message: `서버에 닿지 않습니다(${path}).`,
    hint: '앱 서버가 켜져 있는지 보세요(cd app && npm run dev). 서버 없이 보려면 위의 "오프라인 모의로 보기"를 누르세요.',
    logs: [detail],
  };
}

function asError(j: unknown, status: number): ApiError {
  if (j && typeof j === 'object') {
    const o = j as Record<string, unknown>;
    if (o.error && typeof o.error === 'object') return o.error as ApiError;
    if (typeof o.message === 'string') return { code: String(o.code ?? `HTTP${status}`), message: o.message, hint: o.hint as string | undefined };
  }
  return { code: `HTTP${status}`, message: `서버가 ${status} 응답을 돌려주었습니다.` };
}

/** 서버 응답에서 본문을 꺼낸다. { ok:true, data } / { ok:true, note } / 바로 값, 모두 받는다 */
function unwrap<T>(j: unknown, key?: string): T {
  if (j && typeof j === 'object' && !Array.isArray(j)) {
    const o = j as Record<string, unknown>;
    if (key && key in o) return o[key] as T;
    if ('data' in o && Object.keys(o).every((k) => k === 'ok' || k === 'data')) return o.data as T;
  }
  return j as T;
}

export class HttpApi implements Api {
  readonly kind = 'http' as const;
  private role = 'public';
  setRole(roleId: string) { this.role = roleId; }

  private async raw(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown; text: string }> {
    let res: Response;
    try {
      res = await fetch(BASE + path, {
        method,
        headers: { 'X-Role': this.role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ApiFailure(unreachable(path, String(e)));
    }
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (json === null && !res.ok) throw new ApiFailure(unreachable(path, `${res.status} ${text.slice(0, 200)}`), res.status);
    return { status: res.status, json, text };
  }

  private async get<T>(path: string, key?: string): Promise<T> {
    const { status, json } = await this.raw('GET', path);
    if (status >= 400 || (json && typeof json === 'object' && (json as { ok?: boolean }).ok === false)) {
      throw new ApiFailure(asError(json, status), status);
    }
    return unwrap<T>(json, key);
  }

  /** 거래를 보내는 호출. 거절은 던지지 않고 { ok:false, error } 로 돌려준다 */
  private async tx(path: string, body?: unknown): Promise<TxResult> {
    try {
      const { status, json } = await this.raw('POST', path, body ?? {});
      const o = (json ?? {}) as Record<string, unknown>;
      if (status >= 400 || o.ok === false) return { ok: false, error: asError(json, status) };
      return { ok: true, tx: String(o.tx ?? o.signature ?? ''), note: o.note as Extract<TxResult, { ok: true }>['note'] };
    } catch (e) {
      if (e instanceof ApiFailure) return { ok: false, error: e.error };
      return { ok: false, error: { code: 'ClientError', message: String(e) } };
    }
  }

  health() { return this.get<HealthX>('/health'); }
  roles() { return this.get<RoleX[]>('/roles', 'roles'); }
  pool() { return this.get<PoolView>('/pool', 'pool'); }
  async params(): Promise<ParamItem[]> {
    const p = await this.get<unknown>('/params', 'params');
    if (Array.isArray(p)) return p as ParamItem[];
    // { key: value } 이나 { key: { label, value, unit } } 모양이면 줄로 편다
    return Object.entries((p ?? {}) as Record<string, unknown>).map(([key, v]) =>
      v && typeof v === 'object' && 'value' in (v as object)
        ? ({ key, ...(v as object) } as ParamItem)
        : { key, label: key, value: v as string | number | boolean });
  }
  notes(q: NoteQuery = {}) {
    const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
    return this.get<NoteX[]>('/notes' + (s ? '?' + s : ''), 'notes');
  }
  async note(fp: string): Promise<NoteDetail> {
    const j = await this.get<unknown>('/notes/' + encodeURIComponent(fp));
    const o = j as Record<string, unknown>;
    if (o && o.note && typeof o.note === 'object') return { ...(o.note as NoteX), timeline: (o.timeline as NoteDetail['timeline']) ?? (o.note as NoteDetail).timeline ?? [] };
    return { ...(o as unknown as NoteDetail), timeline: (o as unknown as NoteDetail).timeline ?? [] };
  }
  async quote(q: QuoteQuery): Promise<Quote> {
    const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
    try {
      const r = await this.get<Quote>('/quote?' + s, 'quote');
      return { ...r, source: 'api' };
    } catch (e) {
      // 서버에 미리보기 경로가 없으면 같은 규칙을 화면에서 계산한다(읽기 전용). 화면에 "화면 계산"이라고 적는다
      if (e instanceof ApiFailure && (e.status === 404 || e.status === 405)) {
        const [params, debtors, vessels] = await Promise.all([this.params(), this.debtors().catch(() => []), this.vessels().catch(() => [])]);
        return localQuote(q, params, debtors, vessels);
      }
      throw e;
    }
  }
  async createPermit(input: PermitInput): Promise<PermitResult> {
    try {
      const { status, json } = await this.raw('POST', '/permits', input);
      const o = (json ?? {}) as Record<string, unknown>;
      if (status >= 400 || o.ok === false) return { ok: false, error: asError(json, status) };
      return { ok: true, ...(unwrap<Record<string, unknown>>(o, 'permit') as object) } as PermitResult;
    } catch (e) {
      return { ok: false, error: e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) } };
    }
  }
  registerNote(input: NoteInput) { return this.tx('/notes', input); }
  attachFile(fp: string, file: { kind: 'po' | 'invoice' | 'receipt'; name: string; sha256: string; dataUrl?: string }) {
    return this.tx(`/notes/${encodeURIComponent(fp)}/files`, file);
  }
  act(fp: string, path: NoteActionPath, body?: Record<string, unknown>) { return this.tx(`/notes/${encodeURIComponent(fp)}/${path}`, body); }
  async bankStatements(csv: string): Promise<BankStatementResult> {
    const { status, json } = await this.raw('POST', '/bank/statements', { csv });
    const o = (json ?? {}) as Record<string, unknown>;
    if (status >= 400 || o.ok === false) throw new ApiFailure(asError(json, status), status);
    if (Array.isArray(json)) return { lines: [], proposals: json as MatchProposal[] };
    return { lines: (o.lines as BankStatementResult['lines']) ?? [], proposals: (o.proposals as MatchProposal[]) ?? [], allowance: o.allowance as BankStatementResult['allowance'] };
  }
  async bankApply(items: MatchProposal[]): Promise<BankApplyResult> {
    const { status, json } = await this.raw('POST', '/bank/apply', { items });
    const o = (json ?? {}) as Record<string, unknown>;
    if (status >= 400 || o.ok === false) throw new ApiFailure(asError(json, status), status);
    return (Array.isArray(json) ? json : (o.results as BankApplyResult)) ?? [];
  }
  vessels() { return this.get<VesselX[]>('/vessels', 'vessels'); }
  vessel(key: string) { return this.get<VesselX>('/vessels/' + encodeURIComponent(key), 'vessel'); }
  attestScreening(key: string, body: { sanctionListed: boolean }) { return this.tx(`/vessels/${encodeURIComponent(key)}/screening`, body); }
  attestPortCall(key: string, body: { arrival: number }) { return this.tx(`/vessels/${encodeURIComponent(key)}/calls`, body); }
  debtors() { return this.get<DebtorX[]>('/debtors', 'debtors'); }
  debtor(key: string) { return this.get<DebtorX>('/debtors/' + encodeURIComponent(key), 'debtor'); }
  poolMove(kind: PoolMoveKind, body: { amountUsd?: number; shares?: string }) { return this.tx('/pool/' + kind, body); }
  releaseReserve(pubkey: string) { return this.tx(`/suppliers/${encodeURIComponent(pubkey)}/release-reserve`, {}); }
  members(op: MemberOp) { return this.tx('/members', op); }
  // 관리자 시연 키로 서명한다. 이어 둔 지갑이 있어도 지갑 서명으로 돌리지 않는다(X-Sign-Mode: demo, #/wallet 과 같음)
  async addMember(input: { wallet: string; roleId: string }): Promise<TxResult> {
    try {
      const res = await fetch(BASE + '/wallet/members', {
        method: 'POST', headers: { 'X-Role': this.role, 'X-Sign-Mode': 'demo', 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ wallet: input.wallet.trim(), roleId: input.roleId, kind: 'wallet' }),
      });
      const text = await res.text();
      let j: Record<string, unknown> = {};
      try { j = text ? JSON.parse(text) : {}; } catch { j = {}; }
      if (!res.ok || j.ok === false) return { ok: false, error: asError(j, res.status) };
      return { ok: true, tx: String(j.tx ?? j.signature ?? '') };
    } catch (e) {
      return { ok: false, error: unreachable('/wallet/members', String(e)) };
    }
  }
  async walletMembers(): Promise<WalletMember[]> {
    const res = await fetch(BASE + '/wallet/info', { headers: { 'X-Role': this.role, 'X-Sign-Mode': 'demo', Accept: 'application/json' } }).catch(() => null);
    if (!res || !res.ok) return [];
    const j = await res.json().catch(() => null) as { members?: WalletMember[] } | null;
    return (j?.members ?? []).map((m) => ({ pubkey: m.pubkey, roleId: m.roleId, label: m.label, active: m.active, onChain: m.onChain }));
  }
  pause(paused: boolean) { return this.tx('/admin/pause', { paused }); }
  async form7(supplierPubkey: string) {
    let res: Response;
    try {
      res = await fetch(`${BASE}/reports/form7.csv?supplier=${encodeURIComponent(supplierPubkey)}`, { headers: { 'X-Role': this.role } });
    } catch (e) { throw new ApiFailure(unreachable('/reports/form7.csv', String(e))); }
    const text = await res.text();
    if (!res.ok) { let j: unknown = null; try { j = JSON.parse(text); } catch { /* CSV가 아님 */ } throw new ApiFailure(asError(j, res.status), res.status); }
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    return { filename: m ? decodeURIComponent(m[1]) : 'form7.csv', csv: text };
  }
  subscribe(cb: (ev: { type: string; fp?: string }) => void) {
    if (typeof EventSource === 'undefined') return () => {};
    let es: EventSource | null = null;
    try {
      es = new EventSource(BASE + '/events');
      es.onmessage = (m) => { let d: { type?: string; fp?: string } = {}; try { d = JSON.parse(m.data); } catch { /* 빈 알림 */ } cb({ type: d.type ?? 'changed', fp: d.fp }); };
      ['note', 'pool', 'vessel', 'tx', 'changed'].forEach((t) => es!.addEventListener(t, (m) => {
        let d: { fp?: string } = {}; try { d = JSON.parse((m as MessageEvent).data); } catch { /* 빈 알림 */ } cb({ type: t, fp: d.fp });
      }));
    } catch { /* SSE 없음: 화면이 주기적으로 다시 읽는다 */ }
    return () => es?.close();
  }
  async demoReset() { const r = await this.tx('/demo/reset', {}); return { ok: r.ok }; }
  async permitCheck(fp: string, body: { permitNo: string; vesselId: string }): Promise<PermitCheckResult> {
    const { status, json } = await this.raw('POST', `/review/${encodeURIComponent(fp)}/permit-check`, body);
    if (status >= 400 || (json as { ok?: boolean } | null)?.ok === false) throw new ApiFailure(asError(json, status), status);
    return json as PermitCheckResult;
  }
  saveReview(fp: string, body: ReviewInput) { return this.tx(`/review/${encodeURIComponent(fp)}/checks`, body); }
  requestSupplement(fp: string, body: SupplementInput) { return this.tx(`/review/${encodeURIComponent(fp)}/supplements`, body); }
  answerSupplement(fp: string, id: number, answer: string) { return this.tx(`/review/${encodeURIComponent(fp)}/supplements/${id}/answer`, { answer }); }
  reviewMetrics() { return this.get<ReviewMetrics>('/review/metrics'); }
  demoScene() { return this.get<DemoScene>('/demo/scene'); }
  async demoScenePrepare(opts: { fresh?: boolean } = {}) {
    const { status, json } = await this.raw('POST', '/demo/scene', opts);
    if (status >= 400 || (json && typeof json === 'object' && (json as { ok?: boolean }).ok === false)) throw new ApiFailure(asError(json, status), status);
    return json as DemoScene;
  }
}
