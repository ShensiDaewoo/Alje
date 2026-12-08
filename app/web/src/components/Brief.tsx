// 휴대폰의 기본 화면: 숫자와 상태만 보이는 간단한 화면을 먼저 보이고, 단추를 눌러 전체 화면을 연다.
// 웹(넓은 화면)에서는 전체 화면만 보인다. 규격(여백, 글자 크기, 줄 높이)은 mint.css의 .b- 묶음 한 곳에서 정한다.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { brand } from './Hero';
import { Chev } from './NoteList';

/** 큰 숫자와 작은 단위: USD 39,800 */
export function Usd({ v, cents }: { v: number; cents?: boolean }) {
  return <><span className="u">USD </span>{cents ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(v).toLocaleString('en-US')}</>;
}

export function BriefWrap({ brief, children, more = '자세히 보기' }: { brief: ReactNode; children: ReactNode; more?: string }) {
  const [full, setFull] = useState(false);
  return (
    <div className={`bw${full ? ' full' : ''}`}>
      <div className="bw-brief">
        {brief}
        <button type="button" className="btn secondary wide b-more" aria-expanded="false" onClick={() => { setFull(true); window.scrollTo(0, 0); }}>{more}</button>
        <p className="b-note">화면 속 값은 합성 자료</p>
      </div>
      <div className="bw-full">
        {children}
        <button type="button" className="btn secondary wide b-less" onClick={() => { setFull(false); window.scrollTo(0, 0); }}>간단히 보기</button>
      </div>
    </div>
  );
}

/** 맨 위 요약 카드: 이름표, 큰 숫자, 그 아래 이름과 값 줄 */
export function BSum({ k, v, rows }: { k: ReactNode; v: ReactNode; rows?: [ReactNode, ReactNode][] }) {
  return (
    <section className="b-sum">
      <img className="b-sum-photo" src={brand('mint_hero.jpg')} alt="" />
      <span className="b-k">{k}</span>
      <b className="b-v num">{v}</b>
      {rows && <dl className="b-kv">{rows.map(([a, b], i) => <div key={i}><dt>{a}</dt><dd className="num">{b}</dd></div>)}</dl>}
    </section>
  );
}

/** 이름과 값 줄만 있는 카드 */
export function BKv({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return <dl className="b-card b-kv">{rows.map(([a, b], i) => <div key={i}><dt>{a}</dt><dd className="num">{b}</dd></div>)}</dl>;
}

export function BTitle({ children, meta }: { children: ReactNode; meta?: ReactNode }) {
  return <div className="b-title"><h2>{children}</h2>{meta && <span>{meta}</span>}</div>;
}

/** 한 줄 카드: 제목, 작은 글, 오른쪽 값, 누르면 넘어간다 */
export function BRow({ href, title, sub, value, chip }: { href: string; title: ReactNode; sub?: ReactNode; value?: ReactNode; chip?: ReactNode }) {
  return (
    <Link href={href} className="b-card b-row">
      <span className="b-grow"><b>{title}</b>{sub && <span className="b-sub">{sub}</span>}</span>
      <span className="b-end">{value && <b className="num">{value}</b>}{chip}</span>
      <Chev />
    </Link>
  );
}

export function BEmpty({ children }: { children: ReactNode }) {
  return <div className="b-card b-empty">{children}</div>;
}

/**
 * 휴대폰 하위 화면의 틀(시안 「앱 화면 34」의 뒤로 화살표 화면): 위 머리 그림과 아래 탭을 숨기고
 * 뒤로, 순서, 진행 막대, 제목, 내용, 아래 단추만 844 안에 놓는다. 휴대폰에서만 쓴다.
 */
export function SubScreen({ back, onBack, count, bars, title, children, foot, testid }: {
  back?: string; onBack?: () => void; count?: ReactNode; bars?: [number, number]; title: ReactNode; children: ReactNode; foot?: ReactNode; testid?: string;
}) {
  useEffect(() => { document.body.classList.add('sub-mode'); return () => document.body.classList.remove('sub-mode'); }, []);
  const arrow = <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>;
  return (
    <div className="subscr" data-testid={testid}>
      <div className="sub-top">
        {onBack ? <button type="button" className="sub-back" aria-label="뒤로" onClick={onBack}>{arrow}</button>
          : <Link href={back ?? '/'} className="sub-back" aria-label="뒤로">{arrow}</Link>}
        {count != null && <div className="sub-count">{count}</div>}
      </div>
      {bars && <div className="sub-bars" aria-hidden="true">{Array.from({ length: bars[1] }, (_, i) => <i key={i} className={i < bars[0] ? 'on' : ''} />)}</div>}
      <h1 className="sub-h1">{title}</h1>
      <div className="sub-body">{children}</div>
      <div className="sub-grow" />
      {foot && <div className="sub-foot">{foot}</div>}
    </div>
  );
}
/** 하위 화면의 값 줄 묶음: 왼쪽 이름, 오른쪽 값. 줄을 누르면 열리는 줄은 onClick 을 준다. */
export function SRows({ rows }: { rows: { k: ReactNode; v: ReactNode; strong?: boolean; tone?: 'ok' | 'warn' | 'bad'; onClick?: () => void; href?: string; testid?: string }[] }) {
  return (
    <div className="s-rows">
      {rows.map((r, i) => {
        const inner = <><span className="s-k">{r.k}</span><span className={`s-v${r.strong ? ' strong' : ''}${r.tone ? ' ' + r.tone : ''}`}>{r.v}</span>{(r.onClick || r.href) && <Chev />}</>;
        return r.href ? <Link key={i} href={r.href} className="s-row tap" data-testid={r.testid}>{inner}</Link>
          : r.onClick ? <button key={i} type="button" className="s-row tap" onClick={r.onClick} data-testid={r.testid}>{inner}</button>
          : <div key={i} className="s-row" data-testid={r.testid}>{inner}</div>;
      })}
    </div>
  );
}
