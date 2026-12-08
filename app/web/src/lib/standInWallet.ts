// 대역 키: 이 브라우저가 만든 Ed25519 키(IndexedDB)를 Wallet Standard 지갑처럼 내놓는다(보충 기획 G-025의 대역).
// 실제 지갑이 아니다. 비밀 키는 이 브라우저의 IndexedDB 에 있고 서버로 보내지 않는다. "내보내기"로 파일로 받을 수 있다.
// 서명은 받은 거래(레거시·v0 직렬화)의 메시지에 이 키로 서명해 자기 서명 자리에 넣는 것뿐이다.
import { ed25519 } from '@noble/curves/ed25519';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import { registerWallet } from '@wallet-standard/wallet';
import { base58 } from './base58';

export const STANDIN_NAME = '항적 대역 키(이 브라우저)';
const DB = 'hj-standin';
const STORE = 'keys';
// btoa 는 Latin1 만 받는다: 한글이 든 SVG 는 UTF-8 바이트로 바꿔 base64 로
const utf8b64 = (t: string) => { let s = ''; for (const x of new TextEncoder().encode(t)) s += String.fromCharCode(x); return btoa(s); };
const ICON = `data:image/svg+xml;base64,${utf8b64('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#36454f"/><path d="M9 22 L16 8 L23 22 Z" fill="none" stroke="#e7eff3" stroke-width="2.4"/><text x="16" y="29" font-size="6" text-anchor="middle" fill="#e7eff3">대역</text></svg>')}` as `data:image/svg+xml;base64,${string}`;
const CHAINS = ['solana:localnet', 'solana:devnet'] as const;

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => open.result.close();
    };
  });
}
type Saved = { secret: Uint8Array; created: number };
export async function loadStandIn(): Promise<Saved | null> {
  try { return ((await idb<Saved | undefined>('readonly', (s) => s.get('default'))) ?? null); } catch { return null; }
}
async function createStandIn(): Promise<Saved> {
  const saved = { secret: crypto.getRandomValues(new Uint8Array(32)), created: Date.now() };
  await idb('readwrite', (s) => s.put(saved, 'default'));
  return saved;
}
export async function deleteStandIn() { try { await idb('readwrite', (s) => s.delete('default')); } catch { /* 없음 */ } standIn.reset(); }

/** solana-keygen 과 같은 64바이트 배열(비밀 32 ‖ 공개 32)로 내보낸다 */
export async function exportStandIn(): Promise<string | null> {
  const s = await loadStandIn();
  if (!s) return null;
  const pub = ed25519.getPublicKey(s.secret);
  return JSON.stringify({ note: '대역 키(합성). 항적 시연의 브라우저가 만든 시험 키입니다. 실제 자금을 넣지 마세요.', publicKey: base58(pub), secretKey: [...s.secret, ...pub] });
}

const shortvec = (b: Uint8Array, at: number): [number, number] => {
  let len = 0, size = 0;
  for (;;) { const x = b[at + size]; len |= (x & 0x7f) << (size * 7); size++; if (!(x & 0x80)) break; }
  return [len, size];
};
/** 직렬화된 거래에서 내 서명 자리를 찾아 메시지에 서명해 넣는다 */
export function signSerialized(tx: Uint8Array, secret: Uint8Array, pub: Uint8Array): Uint8Array {
  const out = tx.slice();
  const [nsig, n1] = shortvec(out, 0);
  const msgAt = n1 + nsig * 64;
  const msg = out.subarray(msgAt);
  const v0 = (msg[0] & 0x80) !== 0;
  const h = v0 ? 1 : 0;
  const required = msg[h];
  const [nkeys, n2] = shortvec(msg, h + 3);
  const keysAt = h + 3 + n2;
  for (let i = 0; i < Math.min(required, nkeys, nsig); i++) {
    const k = msg.subarray(keysAt + i * 32, keysAt + i * 32 + 32);
    if (k.every((x, j) => x === pub[j])) {
      out.set(ed25519.sign(msg, secret), n1 + i * 64);
      return out;
    }
  }
  throw new Error('이 거래는 대역 키의 서명을 요구하지 않습니다');
}

class StandInWallet implements Wallet {
  readonly version = '1.0.0' as const;
  readonly name = STANDIN_NAME;
  readonly icon = ICON;
  readonly chains = CHAINS;
  private account: WalletAccount | null = null;
  private secret: Uint8Array | null = null;
  private listeners = new Set<(p: { accounts: readonly WalletAccount[] }) => void>();
  get accounts() { return this.account ? [this.account] : []; }
  get features() {
    return {
      'standard:connect': { version: '1.0.0', connect: async () => { await this.ensure(); return { accounts: this.accounts }; } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { this.account = null; this.secret = null; this.emit(); } },
      'standard:events': { version: '1.0.0', on: (_e: 'change', l: (p: { accounts: readonly WalletAccount[] }) => void) => { this.listeners.add(l); return () => this.listeners.delete(l); } },
      'solana:signTransaction': {
        version: '1.0.0', supportedTransactionVersions: ['legacy', 0],
        signTransaction: async (...inputs: { transaction: Uint8Array }[]) => {
          await this.ensure();
          return inputs.map((i) => ({ signedTransaction: signSerialized(i.transaction, this.secret!, this.account!.publicKey as Uint8Array) }));
        },
      },
      'hangjeok:standin': { version: '1.0.0' },
    } as unknown as Wallet['features'];
  }
  private emit() { for (const l of this.listeners) l({ accounts: this.accounts }); }
  private async ensure() {
    if (this.account) return;
    const saved = (await loadStandIn()) ?? (await createStandIn());
    const pub = ed25519.getPublicKey(saved.secret);
    this.secret = saved.secret;
    this.account = { address: base58(pub), publicKey: pub, chains: CHAINS, features: ['solana:signTransaction'], label: '대역 키' };
    this.emit();
  }
  reset() { this.account = null; this.secret = null; this.emit(); }
}

export const standIn = new StandInWallet();
let registered = false;
export function registerStandIn() {
  if (registered || typeof window === 'undefined') return;
  registered = true;
  registerWallet(standIn);
}
