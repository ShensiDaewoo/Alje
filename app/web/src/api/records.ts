// 체인 밖 기록(서버 records.ts)을 부르는 길. http 이면 서버로, mock 이면 이 브라우저 안의 모의(mock/records.ts)로 간다.
// 점수 이력, 채무자 고객확인, 감액 종결 업체 동의, 등록 연체정보 칸, 배의 당사자와 기항 줄 출처. 프로그램은 이 칸을 읽지 않는다.
import type {
  AccountConsent, AccountConsentInput, DebtorCase, DebtorCaseInput, InvoiceVersions,
  BizCheck, CreditRegInput, CreditRegView, DebtorKyc, DocView, DebtorRecords, FiveNames, GroupBasis, GroupBasisInput, KycInput, MasterNames, Measures, NoteParties, ScoreHistory,
  ShortConsent, ShortConsentInput, VesselRecords,
} from '@shared/records';
import type { ApiError } from '@shared/types';
import { ApiFailure, type Api } from './types';
import type { MockChain } from './mock/core';

export type RecOk<T> = { ok: true; tx: string } & T;
export type RecResult<T> = RecOk<T> | { ok: false; error: ApiError };

export interface RecordsApi {
  scoreHistory(kind: 'vessel' | 'debtor', key: string): Promise<ScoreHistory>;
  kycAll(): Promise<DebtorKyc[]>;
  saveKyc(debtorKey: string, body: KycInput): Promise<RecResult<{ kyc: DebtorKyc }>>;
  debtor(key: string): Promise<DebtorRecords>;
  vessel(key: string): Promise<VesselRecords>;
  consent(fp: string): Promise<ShortConsent | null>;
  giveConsent(fp: string, body: ShortConsentInput): Promise<RecResult<{ consent: ShortConsent }>>;
  credit(fp: string): Promise<CreditRegView>;
  saveCredit(fp: string, body: CreditRegInput & { notified: boolean; objectionClosed: boolean }): Promise<RecResult<{ credit: CreditRegView }>>;
  parties(fp: string): Promise<NoteParties>;
  saveParties(fp: string, body: Partial<FiveNames>): Promise<RecResult<{ parties: NoteParties }>>;
  saveGroupBasis(debtorKey: string, body: GroupBasisInput): Promise<RecResult<{ groupBasis: GroupBasis }>>;
  masters(vesselKey: string): Promise<MasterNames>;
  eraseMasters(vesselKey: string): Promise<RecResult<{ masters: MasterNames }>>;
  measures(): Promise<Measures>;
  bizCheck(fp: string): Promise<BizCheck>;
  views(fp: string): Promise<DocView[]>;
  markViewed(fp: string): Promise<RecResult<{ views: DocView[] }>>;
  debtorCases(): Promise<DebtorCase[]>;
  saveDebtorCase(debtorKey: string, body: DebtorCaseInput): Promise<RecResult<{ debtorCase: DebtorCase }>>;
  accountConsents(): Promise<AccountConsent[]>;
  saveAccountConsent(body: AccountConsentInput): Promise<RecResult<{ consent: AccountConsent }>>;
  invoiceVersions(fp: string): Promise<InvoiceVersions>;
}

function asError(j: unknown, status: number): ApiError {
  const o = (j ?? {}) as { error?: ApiError; code?: string; message?: string; hint?: string };
  if (o.error && typeof o.error === 'object') return o.error;
  return { code: `HTTP${status}`, message: `서버가 ${status} 응답을 돌려주었습니다.` };
}

function http(roleId: string): RecordsApi {
  const raw = async (method: string, path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetch((path.startsWith('/api/') ? '' : '/api/records') + path, {
        method, headers: { 'X-Role': roleId, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ApiFailure({ code: 'ServerUnreachable', message: `서버에 닿지 않습니다(${path}).`, logs: [String(e)] });
    }
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json };
  };
  const get = async <T,>(path: string): Promise<T> => {
    const { status, json } = await raw('GET', path);
    if (status >= 400 || (json as { ok?: boolean } | null)?.ok === false) throw new ApiFailure(asError(json, status), status);
    return json as T;
  };
  const post = async <T,>(path: string, body: unknown, method = 'POST'): Promise<RecResult<T>> => {
    try {
      const { status, json } = await raw(method, path, body);
      const o = (json ?? {}) as Record<string, unknown>;
      if (status >= 400 || o.ok === false) return { ok: false, error: asError(json, status) };
      return { ...(o as T), ok: true, tx: String(o.tx ?? '') };
    } catch (e) {
      return { ok: false, error: e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) } };
    }
  };
  const k = encodeURIComponent;
  return {
    scoreHistory: (kind, key) => get(`/score-history?kind=${kind}&key=${k(key)}`),
    kycAll: () => get('/kyc'),
    saveKyc: (key, body) => post(`/kyc/${k(key)}`, body),
    debtor: (key) => get(`/debtor/${k(key)}`),
    vessel: (key) => get(`/vessel/${k(key)}`),
    consent: (fp) => get(`/consent/${k(fp)}`),
    giveConsent: (fp, body) => post(`/consent/${k(fp)}`, body),
    credit: (fp) => get(`/credit/${k(fp)}`),
    saveCredit: (fp, body) => post(`/credit/${k(fp)}`, body),
    parties: (fp) => get(`/parties/${k(fp)}`),
    saveParties: (fp, body) => post(`/parties/${k(fp)}`, body),
    saveGroupBasis: (key, body) => post(`/group-basis/${k(key)}`, body),
    masters: (key) => get(`/api/masters/${k(key)}`),
    eraseMasters: (key) => post(`/api/masters/${k(key)}`, undefined, 'DELETE'),
    measures: () => get('/measures'),
    bizCheck: (fp) => get(`/biz-check/${k(fp)}`),
    views: (fp) => get(`/views/${k(fp)}`),
    markViewed: (fp) => post(`/views/${k(fp)}`, {}),
    debtorCases: () => get('/debtor-cases'),
    saveDebtorCase: (key, body) => post(`/debtor-case/${k(key)}`, body),
    accountConsents: () => get('/account-consent'),
    saveAccountConsent: (body) => post('/account-consent', body),
    invoiceVersions: (fp) => get(`/invoice-versions/${k(fp)}`),
  };
}

function mock(roleId: string): RecordsApi {
  const c = (window as unknown as { __hangjeokMock?: { chain?: MockChain } }).__hangjeokMock?.chain;
  if (!c) throw new ApiFailure({ code: 'MockMissing', message: '오프라인 모의가 아직 준비되지 않았습니다.' });
  return c.rec.client(c, roleId);
}

/** 지금 세션의 API 종류와 역할로 체인 밖 기록을 부른다 */
export function recordsOf(api: Api, roleId: string): RecordsApi {
  return api.kind === 'mock' ? mock(roleId) : http(roleId);
}
