// 매입 금융회사 쪽 휴대폰 간단 화면이 같이 쓰는 줄 목록. 규칙은 styles/m-operator.css 에 있다.
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { Chev } from '../../components/NoteList';

export type OTone = 'ok' | 'warn' | 'bad' | 'info' | 'sub';
const PATH: Record<string, string> = {
  coin: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 8l3 4 3-4M12 12v5M9.5 13.5h5',
  ship: 'M3 15l2 5h14l2-5-9-3-9 3zM12 12V5h4v8M8 13.5V9h4',
  doc: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20a7.5 7.5 0 0115 0',
  bell: 'M6 16V11a6 6 0 0112 0v5l1.5 2h-15zM10 20.5h4',
};
/** 줄 앞의 네모 그림 */
export function OIco({ kind, tone }: { kind: keyof typeof PATH; tone?: OTone }) {
  return (
    <span className={`o-ico${tone ? ' ' + tone : ''}`} aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={PATH[kind]} /></svg>
    </span>
  );
}

export type ORowT = {
  key: string | number; ico?: ReactNode; title: ReactNode; sub?: ReactNode; subTone?: OTone; value?: ReactNode; valueTone?: OTone;
  href?: string; onClick?: () => void; pressed?: boolean; open?: boolean; detail?: [ReactNode, ReactNode][];
};
/** 흰 카드 안의 줄 목록: 그림, 제목, 작은 글, 오른쪽 값. 누르는 줄은 href 나 onClick 을 준다 */
export function ORows({ rows, cards }: { rows: ORowT[]; cards?: boolean }) {
  return (
    <div className={cards ? 'o-cards' : 'b-card o-rows'}>
      {rows.map((r) => {
        const inner = (
          <>
            {r.ico}
            <span className="o-grow"><b>{r.title}</b>{r.sub != null && <span className={`o-sub${r.subTone ? ' ' + r.subTone : ''}`}>{r.sub}</span>}</span>
            {r.value != null && <b className={`o-val num${r.valueTone ? ' ' + r.valueTone : ''}`}>{r.value}</b>}
            {r.href && <Chev />}
          </>
        );
        const cls = `o-row${cards ? ' b-card' : ''}`;
        return (
          <div className="o-item" key={r.key}>
            {r.href ? <Link href={r.href} className={cls}>{inner}</Link>
              : r.onClick ? <button type="button" className={cls} onClick={r.onClick} aria-pressed={r.pressed} aria-expanded={r.detail ? !!r.open : undefined}>{inner}</button>
              : <div className={cls}>{inner}</div>}
            {r.open && r.detail && <dl className="o-detail">{r.detail.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
          </div>
        );
      })}
    </div>
  );
}

/** 하위 화면의 큰 숫자 카드: 작은 이름표와 큰 값 */
export function OHero({ k, v }: { k: ReactNode; v: ReactNode }) {
  return <div className="o-hero"><span className="o-hero-k">{k}</span><b className="o-hero-v num">{v}</b></div>;
}
