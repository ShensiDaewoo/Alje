// 서명 방식(시연 키 ↔ 지갑)과 지갑 연결. 화면의 API 호출(fetch '/api/...')을 감싸서
//   지갑 모드면 X-Sign-Mode·X-Wallet·X-Wallet-Kind 머리글을 붙이고,
//   서버가 202 { needsSignature } 를 돌려주면 지갑에 서명을 맡긴 뒤 /api/tx/submit 으로 돌려준다(거절하면 /api/tx/cancel).
// 그래서 기존 화면 코드(api/http.ts 등)는 고치지 않는다. 시연 키 모드(기본)에서는 아무것도 하지 않는다.
//
// 지갑은 Wallet Standard(@wallet-standard/app)로 찾는다. 이 앱이 시험한 지갑은 둘뿐이다:
//   모의 지갑(Playwright 시험이 넣은 것, 'hangjeok:mock' 기능) · 대역 키(이 브라우저가 만든 키, standInWallet.ts)
// 그 밖의 지갑(브라우저 확장 등)도 목록에 보이지만 이 앱에서 시험하지 않았다.
import { useSyncExternalStore } from 'react';
import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import { b64 } from './base58';
import { STANDIN_NAME, registerStandIn } from './standInWallet';

export type SignMode = 'demo' | 'wallet';
export type WalletKind = 'mock' | 'standin' | 'wallet';
export type Pending = {
  id: string; tx: string; wallet: string; feePayer: string; context?: string; topUpLamports: number;
  instructions: { program: string; name: string }[]; expiresAt: number; cluster: string;
};
export type WalletState = {
  mode: SignMode;
  wallets: Wallet[];
  wallet: Wallet | null;
  account: WalletAccount | null;
  kind: WalletKind | null;
  pending: Pending | null;
  last: { ok: boolean; text: string; at: number } | null;
  signedCount: number;
};

const LS = { get(k: string) { try { return localStorage.getItem(k); } catch { return null; } }, set(k: string, v: string | null) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* 저장 못 함 */ } } };

let state: WalletState = { mode: LS.get('hj-sign-mode') === 'wallet' ? 'wallet' : 'demo', wallets: [], wallet: null, account: null, kind: null, pending: null, last: null, signedCount: 0 };
const subs = new Set<() => void>();
function set(p: Partial<WalletState>) { state = { ...state, ...p }; subs.forEach((f) => f()); }
export const getWalletState = () => state;
export function useWalletState(): WalletState {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state, () => state);
}

export const kindOf = (w: Wallet | null): WalletKind | null => {
  if (!w) return null;
  if (w.name === STANDIN_NAME || 'hangjeok:standin' in w.features) return 'standin';
  if ('hangjeok:mock' in w.features) return 'mock';
  return 'wallet';
};
export const KIND_LABEL: Record<WalletKind, string> = { mock: '모의 지갑', standin: '대역 키', wallet: '브라우저 지갑(이 앱에서 시험하지 않음)' };
export const KIND_TAG: Record<WalletKind, string> = { mock: '모의', standin: '대역', wallet: '시험 안 함' };
const signable = (w: Wallet) => 'solana:signTransaction' in w.features && 'standard:connect' in w.features;

export function setSignMode(mode: SignMode) {
  LS.set('hj-sign-mode', mode);
  set({ mode });
}

export async function connect(w: Wallet): Promise<WalletAccount> {
  const f = w.features['standard:connect'] as { connect(i?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }> };
  const { accounts } = await f.connect();
  const acc = accounts.find((a) => a.chains.some((c) => c.startsWith('solana:'))) ?? accounts[0];
  if (!acc) throw new Error('지갑이 계정을 주지 않았습니다');
  LS.set('hj-wallet', JSON.stringify({ name: w.name, address: acc.address }));
  set({ wallet: w, account: acc, kind: kindOf(w) });
  return acc;
}
export function disconnect() {
  LS.set('hj-wallet', null);
  set({ wallet: null, account: null, kind: null });
}

/** 지난번에 고른 지갑이 다시 보이면 조용히 다시 잇는다(이미 허락한 계정이 있거나 대역·모의일 때만) */
async function restore() {
  if (state.account) return;
  let saved: { name: string; address: string } | null = null;
  try { saved = JSON.parse(LS.get('hj-wallet') ?? 'null'); } catch { saved = null; }
  if (!saved) return;
  const w = state.wallets.find((x) => x.name === saved!.name);
  if (!w) return;
  const acc = w.accounts.find((a) => a.address === saved!.address);
  if (acc) { set({ wallet: w, account: acc, kind: kindOf(w) }); return; }
  if (kindOf(w) !== 'wallet') await connect(w).catch(() => {});
}

let cluster = 'solana:localnet';
async function sign(p: Pending): Promise<Uint8Array> {
  const { wallet, account } = state;
  if (!wallet || !account) throw new Error('연결한 지갑이 없습니다');
  if (account.address !== p.wallet) throw new Error('서버가 요구한 지갑과 연결한 지갑이 다릅니다');
  const f = wallet.features['solana:signTransaction'] as { signTransaction(...i: { account: WalletAccount; transaction: Uint8Array; chain?: string }[]): Promise<{ signedTransaction: Uint8Array }[]> };
  const [out] = await f.signTransaction({ account, transaction: b64.decode(p.tx), chain: p.cluster || cluster });
  return out.signedTransaction;
}

const isApi = (url: string) => {
  try {
    const u = new URL(url, location.href);
    return u.origin === location.origin && u.pathname.startsWith('/api/') && !u.pathname.startsWith('/api/tx/') && u.pathname !== '/api/events';
  } catch { return false; }
};

let installed = false;
export function installWalletBridge() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  registerStandIn();
  const api = getWallets();
  const refresh = () => { set({ wallets: api.get().filter(signable) }); void restore(); };
  api.on('register', refresh);
  api.on('unregister', refresh);
  refresh();

  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (state.mode !== 'wallet' || !state.account || !isApi(url)) return orig(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    // 화면이 일부러 시연 키 모드로 부르는 곳(관리자의 지갑 회원 등록 등)은 그대로 둔다
    if (headers.get('X-Sign-Mode')) return orig(input, init);
    headers.set('X-Sign-Mode', 'wallet');
    headers.set('X-Wallet', state.account.address);
    headers.set('X-Wallet-Kind', state.kind ?? 'wallet');
    let res = await orig(input, { ...init, headers });
    for (let i = 0; res.status === 202 && i < 8; i++) {
      const j = (await res.clone().json().catch(() => null)) as { needsSignature?: Pending } | null;
      const p = j?.needsSignature;
      if (!p) break;
      cluster = p.cluster || cluster;
      set({ pending: p });
      const h = new Headers(headers);
      h.set('Content-Type', 'application/json');
      try {
        const signed = await sign(p);
        res = await orig('/api/tx/submit', { method: 'POST', headers: h, body: JSON.stringify({ id: p.id, tx: b64.encode(signed) }) });
        set({ pending: null, signedCount: state.signedCount + 1, last: { ok: res.ok, text: `${p.instructions.map((x) => x.name).join(' + ')} · ${res.ok ? '지갑 서명으로 보냄' : '보냈지만 거절'}`, at: Date.now() } });
      } catch (e) {
        res = await orig('/api/tx/cancel', { method: 'POST', headers: h, body: JSON.stringify({ id: p.id, reason: e instanceof Error ? e.message : String(e) }) });
        set({ pending: null, last: { ok: false, text: `지갑이 서명하지 않음: ${e instanceof Error ? e.message : e}`, at: Date.now() } });
      }
    }
    return res;
  };
}
