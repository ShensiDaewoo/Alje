import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { RoleKind, RoleX } from '../api/types';
import { chainTime, daysLabel, short } from '../lib/format';
import { useChainNow, useSession } from '../lib/session';
import { Icon } from './icons';
import { HeroCtx, HeroView, Logo } from './Hero';
import { SignNotice, SignPending } from './SignMode';

export type NavItem = { href: string; label: string; icon: string; external?: boolean; short?: string };

export const ROLE_FALLBACK: { id: string; kind: RoleKind; label: string }[] = [
  { id: 'supplierA', kind: 'supplier', label: '영도 선용품 A(합성)' },
  { id: 'supplierB', kind: 'supplier', label: '남항 선박용품 B(합성)' },
  { id: 'att1', kind: 'attestor', label: '심사 담당 1' },
  { id: 'att2', kind: 'attestor', label: '심사 담당 2' },
  { id: 'admin', kind: 'admin', label: '매입 금융회사(관리자)' },
  { id: 'att0', kind: 'operator', label: '운영자(검증 자리 0, 입항 기록 대조)' },
  { id: 'investor', kind: 'investor', label: '선순위 투자자' },
  { id: 'junior', kind: 'junior', label: '후순위 투자자' },
  { id: 'public', kind: 'public', label: '공개 조회' },
];
export const SHORT: Record<string, string> = {
  supplierA: '업체 A', supplierB: '업체 B', att1: '심사 담당 1', att2: '심사 담당 2', admin: '매입 금융회사', att0: '운영자', investor: '투자자', junior: '후순위', public: '공개',
};

export function homeOf(kind: RoleKind | undefined): string {
  switch (kind) {
    case 'supplier': return '/s';
    case 'attestor': return '/a';
    case 'admin': return '/o';
    case 'operator': return '/a/vessels';
    case 'investor': case 'junior': return '/i';
    default: return '/p';
  }
}

/** 시연 장면(발표 대본의 순서). 모든 역할의 메뉴 끝에 붙는다 */
export const DEMO_NAV: NavItem = { href: '/demo', label: '시연 장면', short: '시연', icon: 'replay' };

export function navFor(kind: RoleKind | undefined): NavItem[] {
  const pub: NavItem = { href: '/p', label: '공개 조회', short: '조회', icon: 'search' };
  switch (kind) {
    case 'supplier':
      return [
        { href: '/s', label: '대시보드', short: '홈', icon: 'home' }, { href: '/s/new', label: '허가서 올리기', short: '허가서', icon: 'doc' },
        { href: '/s/notes', label: '내 채권', icon: 'layers' }, { href: '/s/report', label: '실적표', icon: 'bars' }, pub,
        { href: '/s/receivables', label: '외상 장부', icon: 'list' }, { href: '/s/ledger', label: '장부 대조', icon: 'bank' },
      ];
    case 'attestor':
      return [{ href: '/a', label: '서명 대기열', short: '서명', icon: 'check' }, { href: '/a/vessels', label: '배 심사, 입항', short: '입항', icon: 'ship' }, { href: '/a/notes', label: '모든 채권', short: '채권', icon: 'layers' }, pub];
    case 'admin':
      return [
        { href: '/o', label: '선지급', icon: 'advance' }, { href: '/o/bank', label: '은행 내역 대조', short: '대조', icon: 'bank' },
        { href: '/o/notes', label: '채권 관리', short: '채권', icon: 'layers' },
        { href: '/o/unallocated', label: '입금 미배분', short: '미배분', icon: 'bank' }, { href: '/o/notices', label: '양도 통지서', short: '통지서', icon: 'file' },
        { href: '/o/alerts', label: '경보(체인 밖)', icon: 'eye' },
        { href: '/o/members', label: '회원, 투자자', icon: 'users' }, { href: '/o/settings', label: '설정, 멈춤', icon: 'gear' }, { href: '/o/measure', label: '시연 측정', icon: 'pool' }, pub,
      ];
    case 'operator':
      return [{ href: '/a/vessels', label: '입항 확인', short: '입항', icon: 'ship' }, { href: '/a/notes', label: '모든 채권', short: '채권', icon: 'layers' }, pub];
    case 'investor': case 'junior':
      return [{ href: '/i', label: '풀과 내 지분', short: '풀', icon: 'pool' }, pub];
    default:
      return [pub, { href: '/i', label: '풀', icon: 'pool' }, { href: '/p/registry', label: '공용 등록부(시연)', short: '등록부', icon: 'list' }, { href: './replay/index.html', label: '실행 기록 재생', short: '재생', icon: 'replay', external: true }];
  }
}

function RolePicker() {
  const { roles, roleId, setRole } = useSession();
  const [, navigate] = useLocation();
  const list: (RoleX | (typeof ROLE_FALLBACK)[number])[] = roles.length ? roles : ROLE_FALLBACK;
  const groups: [string, RoleKind[]][] = [['업체', ['supplier']], ['매입 금융회사', ['attestor', 'admin']], ['운영자', ['operator']], ['투자자', ['investor', 'junior']], ['누구나', ['public']]];
  return (
    <div className="role-pick">
      <label htmlFor="role">역할(시연 키)</label>
      <select id="role" value={roleId} onChange={(e) => { const id = e.target.value; setRole(id); navigate(homeOf(list.find((r) => r.id === id)?.kind)); }}>
        {groups.map(([g, kinds]) => (
          <optgroup key={g} label={g}>
            {list.filter((r) => kinds.includes(r.kind)).map((r) => (
              <option key={r.id} value={r.id}>{SHORT[r.id] ?? r.label}{SHORT[r.id] && r.label && !r.label.startsWith(SHORT[r.id]) ? `, ${r.label}` : ''}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

function Clock() {
  const { health, spd } = useSession();
  const now = useChainNow();
  return (
    <div className="chainclock" title={`체인 시각(검증기의 시계). 시연 배포는 하루를 ${spd}초로 줄여 돕니다.`}>
      <b aria-label={`체인 시각 ${chainTime(now)}`}>{health ? chainTime(now, false) : '--:--:--'}</b>
      <span>체인 시각, 하루 = {spd}초, {daysLabel(60, spd)}</span>
    </div>
  );
}

function Lamp() {
  const { mode, health, healthError } = useSession();
  if (mode === 'mock') return <span className="lamp mock" title="이 브라우저 안의 가짜 서버로 돕니다"><i /><span className="lamp-text">오프라인 모의</span></span>;
  if (healthError || !health) return <span className="lamp off" title={healthError?.message}><i /><span className="lamp-text">서버에 닿지 않음</span></span>;
  const ok = health.validatorUp && health.programDeployed && health.configReady;
  return (
    <span className={`lamp${ok ? '' : ' off'}`} title={`${health.rpc}, 프로그램 ${short(health.programId, 6, 4)}`}>
      <i /><span className="lamp-text">{health.validatorUp ? `검증기 켜짐, ${health.cluster === 'local' ? '로컬' : health.cluster === 'devnet' ? '개발망' : '그 밖'}` : '검증기 꺼짐'}{health.validatorUp && !health.configReady ? ', 설정 전' : ''}</span>
    </span>
  );
}

function Start({ onGo }: { onGo: () => void }) {
  return (
    <div className="start" role="dialog" aria-label="알제 시작 화면">
      <div className="logo"><Logo /></div>
      <p className="port">부산항 선용품 업체용</p>
      <h1>바다의 거래<br />신뢰의 기록</h1>
      <span className="bar" aria-hidden="true" />
      <p>부산항에 들어온 배에 납품하고 받을 돈을<br />세관 허가서로 증빙하고 수금까지 추적합니다</p>
      <button type="button" className="go" onClick={onGo}>시작하기</button>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { role, roleId, mode, mockReason, toServer, toMock, healthError } = useSession();
  const [loc] = useLocation();
  const bridgeRef = useRef<HTMLElement>(null);
  const kind = role?.kind ?? ROLE_FALLBACK.find((r) => r.id === roleId)?.kind;
  const nav = [...navFor(kind), DEMO_NAV];
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [claims, setClaims] = useState(0);
  const [statusOpen, setStatusOpen] = useState(false);
  // 시작 화면: 휴대폰 폭에서 처음 한 번만(시안 01). 주소에 ?start=1이면 다시 보인다
  const [start, setStart] = useState(() => {
    try {
      if (new URLSearchParams(location.search).get('start') === '1') return true;
      return window.matchMedia('(max-width: 860px)').matches && !window.navigator.webdriver && localStorage.getItem('alje-started') !== '1';
    } catch { return false; }
  });

  useEffect(() => {
    const el = bridgeRef.current; if (!el) return;
    const set = () => document.documentElement.style.setProperty('--bridge-h', el.offsetHeight + 'px');
    set();
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = 'light'; }, []);
  useEffect(() => { setStatusOpen(false); }, [loc]);
  useEffect(() => {
    if (!statusOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStatusOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [statusOpen]);

  const claim = useCallback(() => { setClaims((c) => c + 1); return () => setClaims((c) => c - 1); }, []);
  const toggleStatus = useCallback(() => setStatusOpen((o) => !o), []);
  const home = homeOf(kind);
  const dot = mode === 'mock' || !!healthError;
  const heroCtx = useMemo(() => ({ slot, claim, toggleStatus, home, dot }), [slot, claim, toggleStatus, home, dot]);

  const isOn = (href: string) => (href === home ? loc === href : loc === href || loc.startsWith(href + '/'));
  const current = nav.find((n) => !n.external && isOn(n.href));
  const fallbackTitle = current?.label ?? (loc.startsWith('/notes/') ? '채권 상세' : loc.startsWith('/wallet') ? '지갑' : loc.startsWith('/receipt/') ? '물품 인수 확인' : '알제');

  return (
    <HeroCtx.Provider value={heroCtx}>
      <div className="app">
        <header className="bridge" ref={bridgeRef}>
          <div className="bridge-main">
            <Link href={home} className="brand" aria-label="알제 처음 화면"><Logo /></Link>
            <p className="bridge-tag">부산항에 들어온 배에 납품하고 받을 돈을 세관 허가서로 증빙하고 수금까지 추적합니다</p>
            <span className="bridge-wave" aria-hidden="true" />
            <div className="bridge-right">
              <button type="button" className="iconbtn" onClick={toggleStatus} aria-label="알림과 상태 열기" aria-expanded={statusOpen}><Icon name="bell" size={30} stroke={1.6} />{dot && <i className="dot" />}</button>
              <span className="bridge-sep" aria-hidden="true" />
              <button type="button" className="avatar-btn" onClick={toggleStatus} aria-label={`역할 바꾸기: ${SHORT[roleId] ?? role?.label ?? ''}`} aria-expanded={statusOpen}>
                <span className="avatar"><Icon name="user" on size={30} /></span><Icon name="chevD" size={22} stroke={2.2} />
              </button>
            </div>
          </div>
          {mode === 'http' && healthError && (
            <div className="banner-bad show" role="alert">
              <span><b>서버(/api/health)에 닿지 않습니다.</b> 앱 서버를 켜거나(<code>cd app &amp;&amp; npm run dev</code>), 서버 없이 화면만 보려면 오프라인 모의로 보세요.</span>
              <button type="button" className="btn small secondary" onClick={toMock}>오프라인 모의로 보기</button>
            </div>
          )}
        </header>

        {/* 종, 사람 단추로 여는 창. 닫혀 있어도 역할 고르기(#role)는 문서에 남는다 */}
        <div className={`statusbox${statusOpen ? '' : ' closed'}`} aria-hidden={!statusOpen}>
          <RolePicker />
          <div className="row between"><Clock /><Lamp /></div>
          {kind === 'supplier' && (
            <nav className="more-nav" aria-label="더 보기">
              {nav.slice(5).map((n) => <Link key={n.href} href={n.href} className="nav"><Icon name={n.icon} />{n.label}</Link>)}
              <a className="nav" href="./replay/index.html" target="_blank" rel="noreferrer"><Icon name="replay" />실행 기록 재생</a>
            </nav>
          )}
          <div className="note" role="note">
            <SignNotice mock={mode === 'mock'} />
            {mode === 'mock' && <span className="mockline"> 오프라인 모의: 이 브라우저 안의 가짜 서버라 체인에 아무것도 보내지 않습니다. 새로 고치면 처음 자료로 돌아갑니다.</span>}
            {mode === 'mock' && mockReason === 'fallback' && <div style={{ marginTop: 8 }}><button type="button" className="btn small secondary" onClick={toServer}>서버로 돌아가기</button></div>}
            {mode === 'http' && healthError && <div style={{ marginTop: 8 }}><button type="button" className="btn small secondary" onClick={toMock}>오프라인 모의로 보기</button></div>}
          </div>
        </div>

        <nav className="sidenav" aria-label="역할 메뉴">
          <span className="swoosh" aria-hidden="true" />
          <div className="who"><b>{SHORT[roleId] ?? role?.label}</b><span>{role?.label ?? ''}</span></div>
          {(kind === 'supplier' ? nav.slice(0, 5) : nav).map((n) => n.external
            ? <a key={n.href} className="nav" href={n.href} target="_blank" rel="noreferrer"><Icon name={n.icon} />{n.label}</a>
            : <Link key={n.href} href={n.href} className="nav" aria-current={isOn(n.href) ? 'page' : undefined}><Icon name={n.icon} on={isOn(n.href)} />{n.label}</Link>)}
          {kind !== 'public' && kind !== 'supplier' && <><div className="sep" /><a className="nav" href="./replay/index.html" target="_blank" rel="noreferrer"><Icon name="replay" />실행 기록 재생</a></>}
        </nav>

        <main className="content" id="main">
          <div className="hero-slot" ref={setSlot} />
          {claims === 0 && slot && <HeroView title={fallbackTitle} />}
          <div className="sheet" key={loc}>{children}</div>
        </main>

        <nav className="tabbar" aria-label="역할 메뉴(휴대폰)">
          {nav.slice(0, 5).map((n) => n.external
            ? <a key={n.href} href={n.href} target="_blank" rel="noreferrer"><Icon name={n.icon} />{n.short ?? n.label}</a>
            : <Link key={n.href} href={n.href} aria-current={isOn(n.href) ? 'page' : undefined}><Icon name={n.icon} on={isOn(n.href)} />{n.short ?? n.label}</Link>)}
        </nav>
        <Toasts />
        <SignPending />
        {start && <Start onGo={() => { try { localStorage.setItem('alje-started', '1'); } catch { /* 저장 못 함 */ } setStart(false); }} />}
      </div>
    </HeroCtx.Provider>
  );
}

function Toasts() {
  const { toasts, dismiss } = useSession();
  return (
    <div className="toasts" aria-live="polite" aria-relevant="additions">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'bad' ? 'alert' : 'status'}>
          <div className="t">{t.title}</div>
          <button type="button" className="x" onClick={() => dismiss(t.id)} aria-label="알림 닫기">×</button>
          {t.body && <div className="b">{t.body}</div>}
          {(t.tx || t.fp) && (
            <div className="m">
              {t.tx && <span className="mono" title={t.tx}>서명 {short(t.tx, 8, 6)}</span>}
              {t.fp && <Link href={`/notes/${t.fp}`} onClick={() => dismiss(t.id)}>채권 항적 보기</Link>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** 다른 역할의 화면이면 바꾸라고 안내한다(읽기는 그대로 보인다) */
export function RoleHint({ kinds, label }: { kinds: RoleKind[]; label: string }) {
  const { role, setRole, roles } = useSession();
  if (!role || kinds.includes(role.kind)) return null;
  const target = (roles.length ? roles : ROLE_FALLBACK).find((r) => kinds.includes(r.kind));
  return (
    <div className="callout warn" style={{ marginBottom: 16 }}>
      <div className="t">{label} 화면입니다</div>
      <div className="row small" style={{ marginTop: 4 }}>
        <span>지금 역할({SHORT[role.id] ?? role.label})로는 볼 수만 있습니다.</span>
        {target && <button type="button" className="btn small secondary" onClick={() => setRole(target.id)}>{SHORT[target.id] ?? target.label}(으)로 바꾸기</button>}
      </div>
    </div>
  );
}
