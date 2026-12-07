// 공개·투자자 화면이 더 부르는 경로(서버 s3routes.ts). Api 모양을 크게 바꾸지 않으려고 따로 둔다.
// http 이면 서버로, mock 이면 이 브라우저 안의 모의(mock/extra.ts)로 간다. 둘이 같은 모양으로 답한다.
import type {
  ApiError, ArrivalAlertView, DepartureInput, PoolExtra, PublicCallInput, RealRecord, RegistryInput, RegistryView, TxResult, WriteDownInput,
} from '@shared/types';
import { ApiFailure, type Api } from './types';
import type { MockExtra } from './mock/extra';

export type PublicCallResult = { ok: true; arrival: number; departure?: number; message: string } | { ok: false; error: ApiError };

export interface ExtraApi {
  arrivalAlerts(vessel?: string): Promise<ArrivalAlertView[]>;
  attestDeparture(vessel: string, body: DepartureInput): Promise<TxResult>;
  addPublicCall(vessel: string, body: PublicCallInput): Promise<PublicCallResult>;
  poolExtra(): Promise<PoolExtra>;
  writeDown(body: WriteDownInput): Promise<TxResult>;
  realRecord(): Promise<RealRecord>;
  registry(): Promise<RegistryView>;
  registryClaim(body: RegistryInput): Promise<TxResult>;
  registryRelease(body: RegistryInput): Promise<TxResult>;
}

function asError(j: unknown, status: number): ApiError {
  const o = (j ?? {}) as { error?: ApiError; code?: string; message?: string; hint?: string };
  if (o.error && typeof o.error === 'object') return o.error;
  if (typeof o.message === 'string') return { code: String(o.code ?? `HTTP${status}`), message: o.message, hint: o.hint };
  return { code: `HTTP${status}`, message: `서버가 ${status} 응답을 돌려주었습니다.` };
}

function http(roleId: string): ExtraApi {
  const raw = async (method: string, path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetch('/api' + path, {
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
  const post = async <T extends { ok: boolean },>(path: string, body: unknown): Promise<T> => {
    try {
      const { status, json } = await raw('POST', path, body);
      const o = (json ?? {}) as Record<string, unknown>;
      if (status >= 400 || o.ok === false) return { ok: false, error: asError(json, status) } as unknown as T;
      return { ok: true, ...o, tx: String(o.tx ?? '') } as unknown as T;
    } catch (e) {
      return { ok: false, error: e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) } } as unknown as T;
    }
  };
  const k = encodeURIComponent;
  return {
    arrivalAlerts: (vessel) => get(`/alerts/arrival${vessel ? `?vessel=${k(vessel)}` : ''}`),
    attestDeparture: (vessel, body) => post(`/vessels/${k(vessel)}/departure`, body),
    addPublicCall: (vessel, body) => post(`/vessels/${k(vessel)}/public-calls`, body),
    poolExtra: () => get('/pool/extra'),
    writeDown: (body) => post('/pool/write-down', body),
    realRecord: () => get('/public/real-record'),
    registry: () => get('/registry'),
    registryClaim: (body) => post('/registry/claim', body),
    registryRelease: (body) => post('/registry/release', body),
  };
}

function mock(roleId: string): ExtraApi {
  const m = (window as unknown as { __hangjeokMock?: { extra?: MockExtra } }).__hangjeokMock?.extra;
  if (!m) throw new ApiFailure({ code: 'MockMissing', message: '오프라인 모의가 아직 준비되지 않았습니다.' });
  return m.client(roleId);
}

/** 지금 세션의 API 종류와 역할로 추가 경로를 부른다 */
export function extraOf(api: Api, roleId: string): ExtraApi {
  return api.kind === 'mock' ? mock(roleId) : http(roleId);
}
