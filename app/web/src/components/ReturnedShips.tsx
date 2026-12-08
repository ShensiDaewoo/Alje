// 받을 돈이 남은 배가 부산항에 다시 들어왔는지 본다.
// 내 열린 채권의 배마다, 납품한 뒤에 생긴 입항 기록(공개 입항 기록 칸)을 찾아 가장 최근 것을 보여 준다.
// 예정 정보는 없다. 공개 기록은 들어온 뒤에만 생기므로 "들어왔습니다"만 말한다.
import { Link } from 'wouter';
import { Chev } from './NoteList';
import { Sec } from './Hero';
import { useData, useSession } from '../lib/session';
import { relDays } from '../lib/format';

type OpenNote = { fp: string; vessel: { key: string; label?: string }; face: { usd: number }; repaid: { usd: number }; deliveryTs: number };

export const berthShort = (b?: string) => (b ?? '').replace(/\(합성\)$/, '');

export function ReturnedShips({ open }: { open: OpenNote[] }) {
  const { data: vessels } = useData((api) => api.vessels(), []);
  const { chainNow, spd } = useSession();
  const now = chainNow();
  const RECENT_DAYS = 14; // 출항 기록이 없거나, 들어온 지 두 주 안인 입항만 보여 준다
  if (!vessels || open.length === 0) return null;
  const rows = [...new Set(open.map((n) => n.vessel.key))].flatMap((key) => {
    const mine = open.filter((n) => n.vessel.key === key);
    const v = vessels.find((x) => x.key === key);
    const first = Math.min(...mine.map((n) => n.deliveryTs));
    const back = (v?.calls ?? []).filter((c) => c.arrival > first && (!c.departure || now - c.arrival <= RECENT_DAYS * spd)).sort((a, b) => b.arrival - a.arrival)[0];
    if (!v || !back) return [];
    return [{ key, name: v.name ?? mine[0].vessel.label ?? '', back, count: mine.length, left: mine.reduce((a, n) => a + (n.face.usd - n.repaid.usd), 0), fp: mine[0].fp }];
  }).sort((a, b) => b.back.arrival - a.back.arrival).slice(0, 2);
  if (rows.length === 0) return null;
  return (
    <section className="d-back" aria-labelledby="d-back-h" data-testid="returned-ships">
      <Sec title="받을 돈 남은 배가 다시 들어왔습니다" id="d-back-h" />
      <div className="card">
        <ul className="rows">
          {rows.map((r) => (
            <li key={r.key}>
              <Link href={`/notes/${r.fp}`} className="rowlink">
                <span className="grow">
                  <b>{r.name}{r.back.publicRecord?.berth ? ` · ${berthShort(r.back.publicRecord.berth)}` : ''}</b>
                  <span className="muted small" style={{ display: 'block' }}>{relDays(r.back.arrival, now, spd)} 입항{r.back.departure ? '' : ' · 출항 기록 없음'}{r.count > 1 ? ` · 내 채권 ${r.count}건` : ''}</span>
                </span>
                <b className="num">USD {Math.round(r.left).toLocaleString('en-US')}</b><Chev />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
