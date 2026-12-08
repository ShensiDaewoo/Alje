// 부산항만공사 영도 국제선용품유통센터 입찰 참가 실적 기준(공고 제2026-142호, 3항 아목):
// 공고일 기준 최근 1년간 외항선 선용품 공급 30건 이상 + 공급 총액 2,500만원 이상, 세관 적재허가서 상 실적만 인정.
// 여기서는 이 앱에 올린 허가서(양식 7 초안과 같은 자료)로 세어 보여 준다. 공사의 확인이 아니다.
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Chev } from './NoteList';
import { Tag } from './ui';
import { parseCsvRows } from '../lib/csv';
import { useSession } from '../lib/session';

export const BPA_MIN_COUNT = 30;
export const BPA_MIN_KRW = 25_000_000;
export const BPA_NOTICE = '부산항만공사 공고 제2026-142호';

export type BpaCount = { count: number; krw: number };

/** 양식 7 초안과 같은 줄에서 최근 1년의 허가 건수(신청번호 기준)와 원화 합계를 센다 */
export function countBpa(csv: string, now = Date.now()): BpaCount {
  const all = parseCsvRows(csv);
  const width = all[0]?.length ?? 0;
  const rows = all.slice(1).filter((r) => r.length === width && width >= 4);
  const from = now - 365 * 86400_000;
  const seen = new Set<string>();
  let krw = 0;
  for (const r of rows) {
    const t = Date.parse(r[1]);
    if (Number.isFinite(t) && (t < from || t > now + 86400_000)) continue;
    seen.add(r[2]);
    krw += Number(String(r[3]).replace(/[^\d.]/g, '')) || 0;
  }
  return { count: seen.size, krw };
}

export function useBpa(): BpaCount | null {
  const { api, role, version } = useSession();
  const [st, setSt] = useState<BpaCount | null>(null);
  const pk = role?.kind === 'supplier' ? role.pubkey : null;
  useEffect(() => {
    let alive = true;
    if (!pk) { setSt(null); return; }
    api.form7(pk).then((o) => { if (alive) setSt(countBpa(o.csv)); }, () => { if (alive) setSt(null); });
    return () => { alive = false; };
  }, [api, pk, version]);
  return st;
}

const man = (krw: number) => `${Math.floor(krw / 10_000).toLocaleString('ko-KR')}만 원`;

function Row({ k, v, p }: { k: string; v: string; p: number }) {
  const done = p >= 1;
  return (
    <div className={`bpa-row${done ? ' done' : ''}`}>
      <span className="k">{k}</span>
      <span className="bpa-bar" role="img" aria-label={`${k} ${Math.round(Math.min(1, p) * 100)}%`}><i style={{ transform: `scaleX(${Math.min(1, p)})` }} /></span>
      <b className="num">{v}</b>
    </div>
  );
}

/** 실적표 화면의 카드 */
export function BpaCard() {
  const b = useBpa();
  if (!b) return null;
  return (
    <section className="card bpa" aria-labelledby="bpa-h" data-testid="bpa-card">
      <div className="bpa-head">
        <b id="bpa-h">영도 국제선용품유통센터 입찰 실적 기준</b>
        <span className="muted">{BPA_NOTICE}, 최근 1년, 세관 적재허가서 실적만 인정</span>
      </div>
      <Row k="공급 건수" v={`${b.count} / ${BPA_MIN_COUNT}건`} p={b.count / BPA_MIN_COUNT} />
      <Row k="공급 총액" v={`${man(b.krw)} / ${man(BPA_MIN_KRW)}`} p={b.krw / BPA_MIN_KRW} />
      <p className="muted bpa-note">이 앱에 올린 허가서로 센 값입니다. 부산항만공사의 확인이 아닙니다. <Tag kind="synthetic" /></p>
    </section>
  );
}

/** 대시보드의 한 줄: 실적표 화면으로 간다 */
export function BpaBriefRow() {
  const b = useBpa();
  if (!b) return null;
  return (
    <Link href="/s/report" className="card briefrow bpa-brief" data-testid="bpa-brief">
      <span className="grow"><b><span className="web-only">부산항만공사 </span>입찰 실적</b><span className="muted">영도 국제선용품유통센터, 최근 1년 적재허가 기준</span></span>
      <span className="cnt num">{b.count} / {BPA_MIN_COUNT}건</span><Chev />
    </Link>
  );
}
