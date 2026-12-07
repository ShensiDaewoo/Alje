// 양식 7(선용품 선적 실적 확인서) 초안. tools/form7.py 의 build·render 를 그대로 부른다.
import { PublicKey } from '@solana/web3.js';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { runPython } from './bank.ts';

/** 시연용 환율(합성 값). 실제 신고에는 그날의 환율을 쓴다 */
export const DEMO_KRW_PER_USD = 1400;
const kstDate = (ts: number) => new Date((ts + 9 * 3600) * 1000).toISOString().slice(0, 10);
const csvCell = (x: string | number) => { const s = String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function form7(ctx: Ctx, role: RoleId, q: { supplier?: string; asof?: string; format?: string }) {
  let supplier: PublicKey | null = null;
  const who = q.supplier || (ctx.role(role).kind === 'supplier' ? role : '');
  if (!who) fail(400, 'BadInput', 'supplier(업체 공개 키나 역할 id)가 필요합니다.');
  try { supplier = new PublicKey(who); } catch { supplier = ctx.roleDefs().some((r) => r.id === who) ? ctx.pubkey(who as RoleId) : null; }
  if (!supplier) fail(400, 'BadInput', `모르는 업체입니다: ${who}`);
  const r0 = ctx.roleOf(supplier!);
  // 전체 신청번호는 그 업체와 운영자에게만 보인다. 다른 역할에게는 가린 번호를 준다
  const full = ctx.role(role).kind === 'admin' || ctx.pubkey(role).equals(supplier!);
  const now = await ctx.chain.now();
  const asof = q.asof && /^\d{4}-\d{2}-\d{2}$/.test(q.asof) ? q.asof : kstDate(now);
  const permits = ctx.store.permits(supplier!.toBase58()).filter((p) => ctx.store.linesOf(p.permit_key).length > 0);
  const rows = permits.map((p) => {
    const usd = Number(BigInt(p.total_micro)) / 1e6;
    // 적재 허가 일자: 업체가 세관 기재란에서 옮겨 적은 허가일자(있으면). 없으면 허가서를 올린 날(시연)
    let permitDate = '';
    try { permitDate = String(JSON.parse(p.fields)?.permitDate ?? ''); } catch { permitDate = ''; }
    return {
      permit_date: /^\d{4}-\d{2}-\d{2}$/.test(permitDate) ? permitDate : kstDate(p.created_ts), permit_no: full ? p.permit_no : p.permit_no_masked,
      krw: String(Math.round(usd * DEMO_KRW_PER_USD)), usd: usd.toFixed(2),
      source_file: p.image_sha ? `app/.data/files/${p.image_sha.slice(0, 16)}…(가린 사진)` : `서버 저장소 허가 ${p.permit_key.slice(0, 12)}…(합성, 사진 없음)`,
      source_page: p.image_sha ? '1' : '',
    };
  });
  const res = runPython('form7_json.py', { rows, asof });
  const name = r0?.label ?? supplier!.toBase58().slice(0, 8);
  if (q.format === 'json') return { kind: 'json' as const, body: { supplier: supplier!.toBase58(), label: name, asof, krwPerUsd: DEMO_KRW_PER_USD, ...res } };
  if (q.format === 'md') return { kind: 'text' as const, filename: `form7-${asof}.md`, contentType: 'text/markdown; charset=utf-8', body: res.markdown as string };
  const kept = res.kept as { date: string; no: string; krw: number; usd: number; src: string; page: string }[];
  const total = kept.reduce((a, k) => a + k.krw, 0);
  const lines = [
    ['순번', '적재 허가 일자', '적재허가서 신청번호', '금액(KRW)', '금액(USD)', '원본 위치'].join(','),
    ...kept.map((k, i) => [i + 1, k.date, k.no, k.krw, k.usd.toFixed(2), k.page ? `${k.src} ${k.page}쪽` : k.src].map(csvCell).join(',')),
    '',
    csvCell(`합계 ${kept.length}건, ${total.toLocaleString('en-US')}원, ${kept.reduce((a, k) => a + k.usd, 0).toFixed(2)}달러`),
    csvCell(`자격 기준(최근 1년 ${res.min_count}건 이상, ${Number(res.min_krw).toLocaleString('en-US')}원 이상): 건수 ${kept.length >= res.min_count ? '충족' : '미달'}, 금액 ${total >= res.min_krw ? '충족' : '미달'}`),
    csvCell(`선용품 선적 실적 확인서(양식 7, 부산항만공사 공고 제2026-142호) 초안 · ${name} · 기준일 ${asof} · 업체가 스스로 만든 정리본(tools/form7.py 규칙)이며 부산항만공사의 확인·인증이 아니다 · 원본 적재허가서를 붙여야 한다 · 시연 환율 1 USD = ${DEMO_KRW_PER_USD} KRW(합성)`),
    ...(res.dropped as [number, string][]).map(([i, why]) => csvCell(`빠진 줄 ${i}: ${why}`)),
  ];
  return { kind: 'text' as const, filename: `form7-${asof}.csv`, contentType: 'text/csv; charset=utf-8', body: '﻿' + lines.join('\r\n') + '\r\n' };
}
