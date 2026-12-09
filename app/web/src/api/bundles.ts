// 체인 밖 묶음과 장부(S2)의 화면 쪽 API. http(서버 app/server/src/bundles.ts·notices.ts·unallocated.ts)와
// mock(이 브라우저 안, mock/bundles.ts)이 같은 모양으로 답한다.
import { useMemo } from 'react';
import type {
  NoticeBatch, NoticeBatchView, OverdueBundle, ReceivablesView, SevenBundle, UnallocApplyResult, UnallocParkInput, UnallocParkResult,
  UnallocSplitInput, UnallocView,
} from '@shared/bundles';
import { ApiFailure, type Api, type ApiError } from './types';
import { MockBundles } from './mock/bundles';
import { useSession } from '../lib/session';

export * from '@shared/bundles';

/** 내려받을 파일 하나 */
export type Dl = { filename: string; blob: Blob };

export interface BundlesApi {
  receivables(supplier?: string, bank?: string): Promise<ReceivablesView>;
  zeroRate(format: 'csv' | 'zip', supplier?: string): Promise<Dl>;
  overdue(supplier?: string): Promise<OverdueBundle>;
  overdueMd(supplier?: string): Promise<Dl>;
  seven(fp: string): Promise<SevenBundle>;
  sevenFile(fp: string, format: 'md' | 'zip'): Promise<Dl>;
  partyExport(supplier?: string): Promise<Dl>;
  notices(): Promise<{ batches: NoticeBatch[]; note: string }>;
  noticeBatch(batch: string): Promise<NoticeBatchView>;
  noticeMd(batch: string): Promise<Dl>;
  /** 보낸 날 적기(체인 밖). 내용증명은 앱 밖에서 보낸다 */
  noticeSent(ids: string[]): Promise<{ ok: boolean; sent: number; on: string }>;
  unallocated(): Promise<UnallocView>;
  park(input: UnallocParkInput): Promise<UnallocParkResult>;
  split(id: number, input: UnallocSplitInput): Promise<UnallocView>;
  apply(id: number): Promise<UnallocApplyResult>;
  cancel(id: number): Promise<UnallocView>;
}

const q = (supplier?: string) => (supplier ? `supplier=${encodeURIComponent(supplier)}` : '');
const withQ = (path: string, ...parts: string[]) => { const s = parts.filter(Boolean).join('&'); return s ? `${path}?${s}` : path; };

class HttpBundles implements BundlesApi {
  constructor(private role: string) {}
  private async fetch(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    let res: Response;
    try {
      res = await fetch('/api' + path, {
        method, headers: { 'X-Role': this.role, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ApiFailure({ code: 'ServerUnreachable', message: `서버에 닿지 않습니다(${path}).`, hint: '앱 서버가 켜져 있는지 보세요.', logs: [String(e)] });
    }
    if (!res.ok) {
      const text = await res.text();
      let j: { error?: ApiError } | null = null;
      try { j = text ? JSON.parse(text) : null; } catch { j = null; }
      throw new ApiFailure(j?.error ?? { code: `HTTP${res.status}`, message: `서버가 ${res.status} 응답을 돌려주었습니다.` }, res.status);
    }
    return res;
  }
  private async json<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetch(method, path, body);
    const j = (await res.json()) as T & { ok?: boolean; error?: ApiError };
    return j;
  }
  private async file(path: string, fallback: string): Promise<Dl> {
    const res = await this.fetch('GET', path);
    const cd = res.headers.get('Content-Disposition') ?? '';
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    return { filename: m ? decodeURIComponent(m[1]) : fallback, blob: await res.blob() };
  }
  receivables(supplier?: string, bank?: string) {
    return bank !== undefined ? this.json<ReceivablesView>('POST', withQ('/receivables', q(supplier)), { bank }) : this.json<ReceivablesView>('GET', withQ('/receivables', q(supplier)));
  }
  zeroRate(format: 'csv' | 'zip', supplier?: string) { return this.file(withQ('/receivables/zero-rate', `format=${format}`, q(supplier)), `영세율첨부.${format}`); }
  overdue(supplier?: string) { return this.json<OverdueBundle>('GET', withQ('/receivables/overdue', q(supplier))); }
  overdueMd(supplier?: string) { return this.file(withQ('/receivables/overdue', 'format=md', q(supplier)), '연체등록신청묶음.md'); }
  seven(fp: string) { return this.json<SevenBundle>('GET', `/notes/${fp}/bundle?format=json`); }
  sevenFile(fp: string, format: 'md' | 'zip') { return this.file(`/notes/${fp}/bundle?format=${format}`, `일곱질문묶음.${format}`); }
  partyExport(supplier?: string) { return this.file(withQ('/export/party', q(supplier)), '당사자기록.json'); }
  notices() { return this.json<{ batches: NoticeBatch[]; note: string }>('GET', '/notices'); }
  noticeBatch(batch: string) { return this.json<NoticeBatchView>('GET', `/notices/${encodeURIComponent(batch)}`); }
  noticeMd(batch: string) { return this.file(`/notices/${encodeURIComponent(batch)}?format=md`, `양도통지서_${batch}.md`); }
  noticeSent(ids: string[]) { return this.json<{ ok: boolean; sent: number; on: string }>('POST', '/notices/sent', { ids }); }
  unallocated() { return this.json<UnallocView>('GET', '/unallocated'); }
  park(input: UnallocParkInput) { return this.json<UnallocParkResult>('POST', '/unallocated', input); }
  split(id: number, input: UnallocSplitInput) { return this.json<UnallocView>('POST', `/unallocated/${id}/split`, input); }
  apply(id: number) { return this.json<UnallocApplyResult>('POST', `/unallocated/${id}/apply`, {}); }
  cancel(id: number) { return this.json<UnallocView>('POST', `/unallocated/${id}/cancel`, {}); }
}

export function bundlesFor(api: Api, roleId: string): BundlesApi {
  return api.kind === 'mock' ? new MockBundles(api, roleId) : new HttpBundles(roleId);
}

/** 지금 역할의 묶음·장부 API */
export function useBundles(): BundlesApi {
  const { api, roleId } = useSession();
  return useMemo(() => bundlesFor(api, roleId), [api, roleId]);
}

/** 내려받기(링크를 눌러 저장) */
export function saveDl(d: Dl) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(d.blob);
  a.download = d.filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
