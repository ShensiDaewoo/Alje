import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'wouter';
import { Icon } from './icons';

/** Shell이 내어 주는 자리. 화면(page)이 <Hero>를 그리면 그 자리에 머리 사진이 들어간다 */
export const HeroCtx = createContext<{ slot: HTMLElement | null; claim: () => () => void; toggleStatus: () => void; home: string; dot: boolean }>({
  slot: null, claim: () => () => {}, toggleStatus: () => {}, home: '/', dot: false,
});

const B = import.meta.env.BASE_URL;
export const brand = (f: string) => `${B}brand/${f}`;

export function Logo() {
  return (
    <>
      <img className="logo-icon" src={brand('logo_icon.png')} alt="" width="130" height="126" />
      <img className="wordmark" src={brand('wordmark_navy.png')} alt="알제" width="204" height="143" />
    </>
  );
}

export type HeroProps = {
  title: ReactNode;
  sub?: ReactNode;
  /** short: 보통 화면, tall: 대시보드, wizard: 허가서 올리기(휴대폰에서 낮게) */
  variant?: 'short' | 'tall' | 'wizard';
  greet?: ReactNode;
  amount?: { k: ReactNode; v: ReactNode };
  /** 금액 아래 작은 숫자 둘(대시보드): 먼저 받은 돈, 심사 중 */
  stats?: { k: ReactNode; v: ReactNode }[];
  /** 종 단추 옆에 적는 이름(대시보드의 역할 이름) */
  who?: ReactNode;
  /** 웹에서 제목을 사진 밖에 두고, 사진 카드 안에는 이 내용을 넣는다(내 채권 화면) */
  webCard?: ReactNode;
  /** 화면 안에 따로 h1이 있으면 머리 제목은 h1로 두지 않는다 */
  plain?: boolean;
};

export function HeroView({ title, sub, variant = 'short', greet, amount, stats, who, webCard, plain }: HeroProps) {
  const { toggleStatus, home, dot } = useContext(HeroCtx);
  // 그림은 한 장이다(낮의 광안대교). 휴대폰의 낮은 머리에는 같은 그림의 다리 쪽 띠를 쓴다
  const mm = variant === 'tall' ? 'mint_hero.jpg' : 'mint_band.jpg';
  const web = 'mint_hero.jpg';
  return (
    <div className={`hero ${variant}${webCard ? ' split' : ''}`}>
      {!webCard && <img className="hero-photo w" src={brand(web)} alt="" />}
      <img className="hero-photo mm" src={brand(mm)} alt="" />
      <Link href={home} className="logo" aria-label="알제 처음 화면"><Logo /></Link>
      <button type="button" className={`bell${who ? ' who' : ''}`} onClick={toggleStatus} aria-label="알림과 상태 열기">{who && <span className="who-t">{who}</span>}<Icon name="bell" />{dot && <i className="dot" />}</button>
      <div className="hero-body">
        {greet && <p className="greet">{greet}</p>}
        {plain ? <div className="h1">{title}</div> : <h1 className="h1">{title}</h1>}
        {sub && <p className="hero-sub">{sub}</p>}
        <span className="bar" aria-hidden="true" />
        {amount && <div className="amount"><span className="k">{amount.k}</span><span className="v num">{amount.v}</span></div>}
        {stats && <div className="hero-stats">{stats.map((s, i) => <div key={i} className="hs"><span className="k">{s.k}</span><span className="v num">{s.v}</span></div>)}</div>}
      </div>
      {webCard && <div className="hero-card"><img className="hero-photo w" src={brand('mint_hero.jpg')} alt="" /><div className="hero-card-body">{webCard}</div></div>}
    </div>
  );
}

export function Hero(props: HeroProps) {
  const { slot, claim } = useContext(HeroCtx);
  useLayoutEffect(() => claim(), [claim]);
  if (!slot) return null;
  return createPortal(<HeroView {...props} />, slot);
}

/** 구역 머리: 분홍 세로 막대 + 제목, 오른쪽에 작은 글 */
export function Sec({ title, meta, id }: { title: ReactNode; meta?: ReactNode; id?: string }) {
  return <div className="sec"><h2 id={id}>{title}</h2>{meta && <span className="meta">{meta}</span>}</div>;
}
