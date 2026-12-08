// 공개 원천 대역과 경보의 화면 쪽 API. http(서버 app/server/src/sources.ts)와 mock(이 브라우저 안, mock/sources.ts)이 같은 모양이다.
import { useMemo } from 'react';
import type {
  BerthAlertsView, DebtorAlertsView, ImportInput, ImportResult, ImportedView, LiveSourceStatus, MatchView, OwnAlertsInput, OwnAlertsView,
} from '@shared/sources';
import { ApiFailure, type Api, type ApiError } from './types';
import { MockSources } from './mock/sources';
import { useSession } from '../lib/session';

export * from '@shared/sources';

export type ImportReply = ImportResult | { ok: false; error: ApiError };

export interface SourcesApi {
  importCalls(input: ImportInput): Promise<ImportReply>;
  imported(): Promise<ImportedView>;
  match(windowHours?: number): Promise<MatchView>;
  ownAlerts(input: OwnAlertsInput): Promise<OwnAlertsView>;
  debtorAlerts(): Promise<DebtorAlertsView>;
  berthAlerts(days?: number): Promise<BerthAlertsView>;
  /** 실제 줄의 출처(실시간·파일 갱신)와 마지막 갱신 시각 */
  source(): Promise<LiveSourceStatus>;
  /** 운영자: 지금 한 번 갱신 */
  refresh(): Promise<LiveSourceStatus>;
}

class HttpSources implements SourcesApi {
  constructor(private role: string) {}
  private async raw(method: 'GET' | 'POST', path: string, body?: unknown) {
    let res: Response;
    try {
      res = await fetch('/api' + path, {
        method, headers: { 'X-Role': this.role, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ApiFailure({ code: 'ServerUnreachable', message: `서버에 닿지 않습니다(${path}).`, hint: '앱 서버가 켜져 있는지 보세요.', logs: [String(e)] });
    }
    const text = await res.text();
    let j: unknown = null;
    try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    const o = (j ?? {}) as { ok?: boolean; error?: ApiError };
    const err = !res.ok || o.ok === false ? o.error ?? { code: `HTTP${res.status}`, message: `서버가 ${res.status} 응답을 돌려주었습니다.` } : null;
    return { status: res.status, j, err };
  }
  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const { status, j, err } = await this.raw(method, path, body);
    if (err) throw new ApiFailure(err, status);
    return j as T;
  }
  async importCalls(input: ImportInput): Promise<ImportReply> {
    const { j, err } = await this.raw('POST', '/public-calls/import', input);
    return err ? { ok: false, error: err } : (j as ImportResult);
  }
  imported() { return this.call<ImportedView>('GET', '/public-calls/imported'); }
  match(windowHours = 6) { return this.call<MatchView>('GET', `/public-calls/match?window=${windowHours}`); }
  ownAlerts(input: OwnAlertsInput) { return this.call<OwnAlertsView>('POST', '/sources/own-alerts', input); }
  debtorAlerts() { return this.call<DebtorAlertsView>('GET', '/alerts/debtor'); }
  berthAlerts(days = 3) { return this.call<BerthAlertsView>('GET', `/alerts/berth?days=${days}`); }
  source() { return this.call<LiveSourceStatus>('GET', '/public-calls/source'); }
  refresh() { return this.call<LiveSourceStatus>('POST', '/public-calls/refresh', {}); }
}

export function sourcesFor(api: Api, roleId: string): SourcesApi {
  return api.kind === 'mock' ? new MockSources(roleId) : new HttpSources(roleId);
}

/** 지금 역할의 공개 원천·경보 API */
export function useSources(): SourcesApi {
  const { api, roleId } = useSession();
  return useMemo(() => sourcesFor(api, roleId), [api, roleId]);
}
