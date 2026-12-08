import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { RoleKind, RoleX } from '../api/types';
import { chainTime, daysLabel, short } from '../lib/format';
import { useChainNow, useSession } from '../lib/session';
import { Icon } from './icons';
import { SignNotice, SignPending } from './SignMode';

export type NavItem = { href: string; label: string; icon: string; external?: boolean };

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
export const DEMO_NAV: NavItem = { href: '/demo', label: '시연 장면', icon: 'replay' };

export function navFor(kind: RoleKind | undefined): NavItem[] {
  const pub: NavItem = { href: '/p', label: '공개 조회', icon: 'eye' };
  switch (kind) {
    case 'supplier':
      return [
        { href: '/s', label: '대시보드', icon: 'home' }, { href: '/s/new', label: '허가서 올리기', icon: 'upload' },
        { href: '/s/receivables', label: '외상 장부', icon: 'list' },
        { href: '/s/notes', label: '내 채권', icon: 'list' }, { href: '/s/report', label: '양식 7 초안', icon: 'file' }, { href: '/s/ledger', label: '장부 대조', icon: 'bank' }, pub,
      ];
    case 'attestor':
      return [{ href: '/a', label: '서명 대기열', icon: 'check' }, { href: '/a/vessels', label: '배 심사·입항', icon: 'ship' }, { href: '/a/notes', label: '모든 채권', icon: 'list' }, pub];
    case 'admin':
      return [
        { href: '/o', label: '선지급', icon: 'advance' }, { href: '/o/bank', label: '은행 내역 대조', icon: 'bank' },
        { href: '/o/notes', label: '채권 관리', icon: 'list' },
        { href: '/o/unallocated', label: '입금 미배분', icon: 'bank' }, { href: '/o/notices', label: '양도 통지서', icon: 'file' },
        { href: '/o/alerts', label: '경보(체인 밖)', icon: 'eye' },
        { href: '/o/members', label: '회원·투자자', icon: 'users' }, { href: '/o/settings', label: '설정·멈춤', icon: 'gear' }, { href: '/o/measure', label: '시연 측정', icon: 'pool' }, pub,
      ];
    case 'operator':
      return [{ href: '/a/vessels', label: '입항 확인', icon: 'ship' }, { href: '/a/notes', label: '모든 채권', icon: 'list' }, pub];
    case 'investor': case 'junior':
      return [{ href: '/i', label: '풀과 내 지분', icon: 'pool' }, pub];
    default:
      return [pub, { href: '/i', label: '풀', icon: 'pool' }, { href: '/p/registry', label: '공용 등록부(시연)', icon: 'list' }, { href: './replay/index.html', label: '실행 기록 재생', icon: 'replay', external: true }];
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
              <option key={r.id} value={r.id}>{SHORT[r.id] ?? r.label}{SHORT[r.id] && r.label && !r.label.startsWith(SHORT[r.id]) ? ` · ${r.label}` : ''}</option>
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
      <span>체인 시각 · 하루 = {spd}초 · {daysLabel(60, spd)}</span>
    </div>
  );
}

function Lamp() {
  const { mode, health, healthError } = useSession();
  if (mode === 'mock') return <span className="lamp mock" title="이 브라우저 안의 가짜 서버로 돕니다"><i /><span className="lamp-text">오프라인 모의</span></span>;
  if (healthError || !health) return <span className="lamp off" title={healthError?.message}><i /><span className="lamp-text">서버 닿지 않음</span></span>;
  const ok = health.validatorUp && health.programDeployed && health.configReady;
  return (
    <span className={`lamp${ok ? '' : ' off'}`} title={`${health.rpc} · 프로그램 ${short(health.programId, 6, 4)}`}>
      <i /><span className="lamp-text">{health.validatorUp ? `검증기 켜짐 · ${health.cluster === 'local' ? '로컬' : health.cluster === 'devnet' ? '개발망' : '그 밖'}` : '검증기 꺼짐'}{health.validatorUp && !health.configReady ? ' · 설정 전' : ''}</span>
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { role, roleId, mode, mockReason, toServer, toMock, healthError } = useSession();
  const [loc] = useLocation();
  const bridgeRef = useRef<HTMLElement>(null);
  const kind = role?.kind ?? ROLE_FALLBACK.find((r) => r.id === roleId)?.kind;
  const nav = [...navFor(kind), DEMO_NAV];
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('hj-theme') || 'auto'; } catch { return 'auto'; } });

  useEffect(() => {
    const el = bridgeRef.current; if (!el) return;
    const set = () => document.documentElement.style.setProperty('--bridge-h', el.offsetHeight + 'px');
    set();
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('hj-theme', theme); } catch { /* 저장 못 함 */ }
  }, [theme]);

  const isOn = (href: string) => (href === homeOf(kind) ? loc === href : loc === href || loc.startsWith(href + '/'));

  return (
    <div className="app">
      <header className="bridge" ref={bridgeRef}>
        <div className="bridge-main">
          <Link href={homeOf(kind)} className="brand" aria-label="항적 처음 화면">
            <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 25 C 10 23, 12 16, 16 14 S 23 9, 27 6" fill="none" stroke="#e0569f" strokeWidth="2.6" strokeLinecap="round" /><circle cx="27" cy="6" r="3.2" fill="none" stroke="#e7eff3" strokeWidth="1.8" /><circle cx="27" cy="6" r="1.1" fill="#e7eff3" /><circle cx="5" cy="25" r="2" fill="#e7eff3" /></svg>
            <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}><b>항적</b><span>부산 선용품 납품 채권</span></span>
          </Link>
          <RolePicker />
          <Clock />
          <Lamp />
        </div>
        <div className="notice" role="note">
          <SignNotice mock={mode === 'mock'} />
          {mode === 'mock' && <span className="mockline more">· 오프라인 모의: 이 브라우저 안의 가짜 서버라 체인에 아무것도 보내지 않습니다. 새로 고치면 처음 자료로 돌아갑니다.</span>}
          <span className="mobile-only">· 합성 자료{mode === 'mock' ? ' · 오프라인 모의' : ''}</span>
          {mode === 'mock' && mockReason === 'fallback' && <button type="button" onClick={toServer}>서버로 돌아가기</button>}
        </div>
        {mode === 'http' && healthError && (
          <div className="banner-bad" role="alert">
            <span><b>서버(/api/health)에 닿지 않습니다.</b> 앱 서버를 켜거나(<code>cd app &amp;&amp; npm run dev</code>), 서버 없이 화면만 보려면 오프라인 모의로 보세요.</span>
            <button type="button" className="btn small secondary" onClick={toMock}>오프라인 모의로 보기</button>
          </div>
        )}
      </header>

      <nav className="sidenav" aria-label="역할 메뉴">
        <div className="who"><b>{SHORT[roleId] ?? role?.label}</b><span>{role?.label ?? ''}</span></div>
        {nav.map((n) => n.external
          ? <a key={n.href} className="nav" href={n.href} target="_blank" rel="noreferrer"><Icon name={n.icon} />{n.label}</a>
          : <Link key={n.href} href={n.href} className="nav" aria-current={isOn(n.href) ? 'page' : undefined}><Icon name={n.icon} />{n.label}</Link>)}
        {kind !== 'public' && <><div className="sep" /><a className="nav" href="./replay/index.html" target="_blank" rel="noreferrer"><Icon name="replay" />실행 기록 재생</a></>}
        <div className="foot">
          <label>화면 밝기{' '}
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="auto">기기 설정</option><option value="light">밝게</option><option value="dark">어둡게</option>
            </select>
          </label>
        </div>
      </nav>

      <main className="content" id="main">{children}</main>

      <nav className="tabbar" aria-label="역할 메뉴(휴대폰)">
        {nav.slice(0, 5).map((n) => n.external
          ? <a key={n.href} href={n.href} target="_blank" rel="noreferrer"><Icon name={n.icon} />{n.label}</a>
          : <Link key={n.href} href={n.href} aria-current={isOn(n.href) ? 'page' : undefined}><Icon name={n.icon} />{n.label}</Link>)}
      </nav>
      <Toasts />
      <SignPending />
    </div>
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
