import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HttpApi } from '../api/http';
import { MockApi } from '../api/mock';
import { ApiFailure, type Api, type ApiError, type HealthX, type RoleX, type TxResult } from '../api/types';

export type Toast = { id: number; kind: 'ok' | 'bad' | 'info'; title: string; body?: string; tx?: string; fp?: string };

type Session = {
  api: Api;
  mode: 'http' | 'mock';
  mockReason: 'env' | 'fallback' | 'url' | null;
  toMock(): void;
  toServer(): void;
  roleId: string;
  setRole(id: string): void;
  roles: RoleX[];
  role: RoleX | undefined;
  health: HealthX | null;
  healthError: ApiError | null;
  spd: number;
  chainNow(): number;
  version: number;
  bump(): void;
  toasts: Toast[];
  toast(t: Omit<Toast, 'id'>): void;
  dismiss(id: number): void;
  txToast(title: string, r: TxResult, fp?: string): void;
};

const Ctx = createContext<Session | null>(null);

const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string | null) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* 저장 못 함 */ } },
  sget(k: string) { try { return sessionStorage.getItem(k); } catch { return null; } },
  sset(k: string, v: string | null) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* 저장 못 함 */ } },
};

function initialMode(): { mode: 'http' | 'mock'; reason: Session['mockReason'] } {
  const q = new URLSearchParams(location.search);
  if (q.get('api') === 'mock' || q.get('mock') === '1') return { mode: 'mock', reason: 'url' };
  if (q.get('api') === 'http') return { mode: 'http', reason: null };
  if (import.meta.env.VITE_API === 'mock') return { mode: 'mock', reason: 'env' };
  if (store.sget('hj-mode') === 'mock') return { mode: 'mock', reason: 'fallback' };
  return { mode: 'http', reason: null };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const init = useMemo(initialMode, []);
  const [mode, setMode] = useState(init.mode);
  const [mockReason, setMockReason] = useState(init.reason);
  const api = useMemo<Api>(() => (mode === 'mock' ? new MockApi() : new HttpApi()), [mode]);
  const [roleId, setRoleId] = useState<string>(() => store.get('hj-role') || 'supplierA');
  const [roles, setRoles] = useState<RoleX[]>([]);
  const [health, setHealth] = useState<HealthX | null>(null);
  const [healthError, setHealthError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const clock = useRef<{ chain: number; at: number } | null>(null);
  const seq = useRef(1);

  api.setRole(roleId);

  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const setRole = useCallback((id: string) => { store.set('hj-role', id); api.setRole(id); setRoleId(id); setVersion((v) => v + 1); }, [api]);

  const loadHealth = useCallback(async () => {
    try {
      const h = await api.health();
      clock.current = { chain: h.chainTime, at: performance.now() };
      setHealth(h); setHealthError(null);
    } catch (e) {
      setHealth(null);
      setHealthError(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });
    }
  }, [api]);

  useEffect(() => {
    loadHealth();
    const t = setInterval(loadHealth, 8000);
    return () => clearInterval(t);
  }, [loadHealth]);

  useEffect(() => {
    let alive = true;
    api.roles().then((r) => { if (alive) setRoles(r); }).catch(() => { if (alive) setRoles([]); });
    return () => { alive = false; };
  }, [api, version]);

  // 서버 알림(SSE, 모의는 안쪽 알림)이 오면 화면 자료를 다시 읽는다
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = api.subscribe(() => { if (t) clearTimeout(t); t = setTimeout(() => setVersion((v) => v + 1), 120); });
    return () => { off(); if (t) clearTimeout(t); };
  }, [api]);

  const chainNow = useCallback(() => {
    const c = clock.current;
    if (!c) return Math.floor(Date.now() / 1000);
    return Math.floor(c.chain + (performance.now() - c.at) / 1000);
  }, []);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);
  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = seq.current++;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    setTimeout(() => dismiss(id), t.kind === 'bad' ? 12000 : 7000);
  }, [dismiss]);
  const txToast = useCallback((title: string, r: TxResult, fp?: string) => {
    if (r.ok) toast({ kind: 'ok', title: `${title}: 보냈습니다`, tx: r.tx || undefined, fp: fp ?? r.note?.fp });
    // 부르는 쪽이 「… 거절」로 넘겨도 「… 거절: 거절」로 겹치지 않게 한다
    else toast({ kind: 'bad', title: `${title.replace(/ 거절$/, '')}: 거절`, body: `${r.error.message}${r.error.code ? ` (${r.error.code})` : ''}`, fp });
  }, [toast]);

  const toMock = useCallback(() => { store.sset('hj-mode', 'mock'); setMockReason('fallback'); setMode('mock'); setVersion((v) => v + 1); }, []);
  const toServer = useCallback(() => { store.sset('hj-mode', null); setMockReason(null); setMode('http'); setVersion((v) => v + 1); }, []);

  const value: Session = {
    api, mode, mockReason, toMock, toServer, roleId, setRole, roles, role: roles.find((r) => r.id === roleId),
    health, healthError, spd: health?.demo.secondsPerDay ?? 3, chainNow, version, bump, toasts, toast, dismiss, txToast,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider 밖');
  return s;
}

/** 자료 읽기. 거래가 들어가거나 역할이 바뀌면 다시 읽고, 다시 읽는 동안 앞 값을 그대로 보인다 */
export function useData<T>(fn: (api: Api) => Promise<T>, deps: unknown[] = []) {
  const { api, version } = useSession();
  const [state, setState] = useState<{ data: T | undefined; error: ApiError | null; loading: boolean }>({ data: undefined, error: null, loading: true });
  const [local, setLocal] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn(api).then(
      (data) => { if (alive) setState({ data, error: null, loading: false }); },
      (e) => { if (alive) setState((s) => ({ data: s.data, error: e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }, loading: false })); },
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, version, local, ...deps]);
  return { ...state, reload: () => setLocal((x) => x + 1) };
}

/** 1초마다 다시 그리는 체인 시각 */
export function useChainNow(ms = 1000): number {
  const { chainNow } = useSession();
  const [now, setNow] = useState(chainNow());
  useEffect(() => { const t = setInterval(() => setNow(chainNow()), ms); return () => clearInterval(t); }, [chainNow, ms]);
  return now;
}
