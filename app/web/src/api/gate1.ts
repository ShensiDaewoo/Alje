// 관문 1 업체 도구와 시연 측정의 화면 쪽 API. http(서버 app/server/src/gate1.ts)와 mock(이 브라우저 안)이 같은 모양이다.
import { useMemo } from 'react';
import type {
  LedgerForm7, LedgerInput, LedgerResult, LedgerTemplate, MetricsSummary, OutputKind, RegistrationMetric, ScreenResult, SupplierMetrics,
} from '@shared/gate1';
import { ApiFailure, type Api, type ApiError } from './types';
import { MockGate1 } from './mock/gate1';
import { useSession } from '../lib/session';

export * from '@shared/gate1';

/** 양식 7 한 행(서버 tools/form7.py 결과 그대로) */
export type Form7Row = { date: string; no: string; krw: number; usd: number; src: string; page: string };

export interface Gate1Api {
  ledgerSample(): Promise<LedgerTemplate>;
  ledgerFromApp(): Promise<LedgerTemplate>;
  reconcileLedger(input: LedgerInput): Promise<LedgerResult>;
  ledgerForm7(input: LedgerInput): Promise<LedgerForm7>;
  screen(q: { vessel?: string; imo?: string }): Promise<ScreenResult>;
  form7Rows(supplier: string): Promise<{ rows: Form7Row[]; krwPerUsd?: number }>;
  recordRegistration(m: RegistrationMetric): Promise<SupplierMetrics>;
  recordOutput(kind: OutputKind): Promise<void>;
  supplierMetrics(supplier?: string): Promise<SupplierMetrics>;
  metricsSummary(): Promise<MetricsSummary>;
}

class HttpGate1 implements Gate1Api {
  constructor(private role: string) {}
  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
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
    if (!res.ok || o.ok === false) throw new ApiFailure(o.error ?? { code: `HTTP${res.status}`, message: `서버가 ${res.status} 응답을 돌려주었습니다.` }, res.status);
    return j as T;
  }
  ledgerSample() { return this.call<LedgerTemplate>('GET', '/gate1/ledger/sample'); }
  ledgerFromApp() { return this.call<LedgerTemplate>('GET', '/gate1/ledger/from-app'); }
  reconcileLedger(input: LedgerInput) { return this.call<LedgerResult>('POST', '/gate1/ledger', input); }
  ledgerForm7(input: LedgerInput) { return this.call<LedgerForm7>('POST', '/gate1/ledger/form7', input); }
  screen(q: { vessel?: string; imo?: string }) { return this.call<ScreenResult>('POST', '/gate1/screen', q); }
  async form7Rows(supplier: string) {
    const j = await this.call<{ kept: Form7Row[]; krwPerUsd?: number }>('GET', `/reports/form7.csv?supplier=${encodeURIComponent(supplier)}&format=json`);
    return { rows: j.kept ?? [], krwPerUsd: j.krwPerUsd };
  }
  recordRegistration(m: RegistrationMetric) { return this.call<SupplierMetrics>('POST', '/metrics/registration', m); }
  async recordOutput(kind: OutputKind) { await this.call('POST', '/metrics/output', { kind }); }
  supplierMetrics(supplier?: string) { return this.call<SupplierMetrics>('GET', '/metrics/supplier' + (supplier ? `?supplier=${encodeURIComponent(supplier)}` : '')); }
  metricsSummary() { return this.call<MetricsSummary>('GET', '/metrics/summary'); }
}

export function gate1For(api: Api, roleId: string): Gate1Api {
  return api.kind === 'mock' ? new MockGate1(roleId) : new HttpGate1(roleId);
}

/** 지금 역할의 관문 1 API */
export function useGate1(): Gate1Api {
  const { api, roleId } = useSession();
  return useMemo(() => gate1For(api, roleId), [api, roleId]);
}
