import { useMemo, useState } from 'react';
import type { Grade } from '../api/types';
import { usd } from '../lib/format';
import { coverLossLayers } from '../api/rules';

/** 점수 반원(0~1000). 등급 구간 D·C·B·A를 2px 틈으로 나누고 지금 점수에 표시선을 둔다 */
export function ScoreGauge({ score, grade, label }: { score: number; grade: Grade; label: string }) {
  const R = 100, cx = 120, cy = 138, sw = 18;
  const ang = (v: number) => Math.PI * (1 - v / 1000);
  const pt = (v: number, r: number) => [cx + r * Math.cos(ang(v)), cy - r * Math.sin(ang(v))];
  const arc = (a: number, b: number) => {
    const [x1, y1] = pt(a, R); const [x2, y2] = pt(b, R);
    return `M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}`;
  };
  const bands: { from: number; to: number; g: Grade }[] = [
    { from: 0, to: 300, g: 'D' }, { from: 300, to: 500, g: 'C' }, { from: 500, to: 700, g: 'B' }, { from: 700, to: 1000, g: 'A' },
  ];
  const gap = 6; // 점수 단위 틈(약 2px)
  const [mx1, my1] = pt(score, R - sw / 2 - 6);
  const [mx2, my2] = pt(score, R + sw / 2 + 6);
  return (
    <figure style={{ margin: 0, flex: '0 1 260px', minWidth: 200 }}>
      <svg className="gauge" viewBox="0 0 240 160" role="img" aria-label={`${label}: ${score}점, ${grade}등급 (0~1000점, 300, 500, 700점에서 등급이 바뀝니다)`}>
        {bands.map((b) => (
          <path key={b.g} d={arc(b.from + (b.from ? gap / 2 : 0), b.to - (b.to < 1000 ? gap / 2 : 0))} fill="none"
            stroke={`var(--g-${b.g.toLowerCase()})`} strokeWidth={sw} opacity={b.g === grade ? 1 : 0.28} />
        ))}
        {bands.map((b) => {
          const [x, y] = pt((b.from + b.to) / 2, R + sw + 4);
          return <text key={'t' + b.g} x={x} y={y} fontSize="11" textAnchor="middle" dominantBaseline="middle" style={{ fill: 'var(--sub)' }}>{b.g}</text>;
        })}
        <line x1={mx1} y1={my1} x2={mx2} y2={my2} stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
        <text x={cx} y={cy - 22} fontSize="34" fontWeight="600" textAnchor="middle">{score}</text>
        <text x={cx} y={cy + 2} fontSize="13" textAnchor="middle" style={{ fill: 'var(--sub)' }}>{grade}등급, 1000점 만점</text>
      </svg>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  );
}

/** 손실이 메워지는 순서: 업체 유보금 → 후순위 → 선순위. 가정한 손실을 움직이면 각 층이 얼마를 떠안는지 보인다 */
export function LossLayers({ supplierReserve, juniorCash, seniorNav, supplierLabel }: { supplierReserve: number; juniorCash: number; seniorNav: number; supplierLabel: string }) {
  const max = Math.max(1000, Math.round((supplierReserve + juniorCash) * 1.25));
  const [loss, setLoss] = useState(Math.min(max, Math.round((supplierReserve + juniorCash) * 0.25 / 100) * 100 || 1000));
  const [a, b, c] = useMemo(() => coverLossLayers(loss, supplierReserve, juniorCash), [loss, supplierReserve, juniorCash]);
  const total = supplierReserve + juniorCash + seniorNav || 1;
  const w = (x: number) => `${Math.max(0.6, (x / total) * 100)}%`;
  const layers = [
    { k: `${supplierLabel} 유보금`, v: supplierReserve, hit: a, color: 'var(--l1)' },
    { k: '후순위(공동 준비금)', v: juniorCash, hit: b, color: 'var(--l2)' },
    { k: '선순위', v: seniorNav, hit: c, color: 'var(--l3)' },
  ];
  return (
    <div>
      <div className="layers" role="img" aria-label={`손실을 메우는 층: ${layers.map((l) => `${l.k} ${usd(l.v)}`).join(', ')}`}>
        {layers.map((l) => <div key={l.k} style={{ width: w(l.v), background: l.color }} title={`${l.k} ${usd(l.v)}`} />)}
      </div>
      <div className="legend">
        {layers.map((l, i) => <span key={l.k}><i style={{ background: l.color }} />{i + 1}. {l.k} <b className="num">{usd(l.v)}</b></span>)}
      </div>
      <div className="field" style={{ marginTop: 16 }}>
        <label htmlFor="lossr">가정한 손실(선지급 원금 중 돌아오지 않은 돈): <b className="num">{usd(loss)}</b></label>
        <input id="lossr" type="range" min={0} max={max} step={100} value={loss} onChange={(e) => setLoss(Number(e.target.value))} />
      </div>
      <table className="tbl" style={{ marginTop: 6 }}>
        <thead><tr><th>메우는 순서</th><th className="r">떠안는 돈</th><th className="r">층에 남는 돈</th></tr></thead>
        <tbody>
          {layers.map((l, i) => (
            <tr key={l.k}>
              <td><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: l.color, marginRight: 8 }} />{i + 1}. {l.k}</td>
              <td className="r num">{usd(l.hit)}</td>
              <td className="r num">{usd(Math.max(0, l.v - l.hit))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small sub" style={{ marginTop: 8 }}>
        손실은 그 채권을 올린 업체의 유보금에서 먼저 뺍니다. 다른 업체의 유보금은 돌려줄 돈이라 건드리지 않습니다. 모자라면 후순위, 그래도 모자라면 선순위가 떠안습니다(프로그램의 <code>cover_loss_layers</code>와 같은 순서).
      </p>
    </div>
  );
}

/** 한도 막대: 쓴 것 / 한도 */
export function CapBar({ used, limit, label }: { used: number; limit: number; label: string }) {
  const p = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <div className="row between small"><span>{label}</span><span className="num">{usd(used)} / {usd(limit)}</span></div>
      <div className="bar" role="img" aria-label={`${label} ${p.toFixed(0)}%`} style={{ marginTop: 4 }}><i style={{ width: `${p}%`, background: p > 85 ? 'var(--bad)' : 'var(--l3)' }} /></div>
    </div>
  );
}
