// 지갑 서명 모드의 요청 범위(AsyncLocalStorage). 화면이 X-Sign-Mode: wallet 과 X-Wallet: <공개 키> 를 보내면
// 그 요청을 처리하는 동안 고른 역할의 키 자리에 "지갑 자리"(비밀 키 없음)가 들어간다. 그래서 ops.ts 의 거래 만들기는
// 그대로 두고, 거래를 보내는 곳(Chain.send)에서 서명 안 한 거래를 화면으로 돌려준다(walletTx.ts).
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Keypair, PublicKey } from '@solana/web3.js';
import type { RoleId } from './keys.ts';

/** 지갑이 서명할 자리. 비밀 키가 없다(서버는 이 키로 서명하지 못한다) */
export class WalletSigner {
  readonly isWalletSigner = true;
  constructor(readonly publicKey: PublicKey) {}
  get secretKey(): Uint8Array { throw new Error('지갑 키의 비밀 키는 서버에 없다(지갑 서명 모드)'); }
}
export const isWalletSigner = (k: unknown): k is WalletSigner => Boolean(k) && (k as WalletSigner).isWalletSigner === true;

/** 화면에 돌려줄 "서명해 주세요" 하나 */
export type PendingView = {
  id: string; tx: string; wallet: string; feePayer: string; context?: string; topUpLamports: number;
  instructions: { program: string; name: string }[]; expiresAt: number; cluster: string;
};

/** 요청 처리(op)와 서명 요청을 잇는 통로. op 가 서명이 필요하면 offer 하고, HTTP 쪽은 next 로 받는다 */
export class Channel {
  private waiter: ((p: PendingView) => void) | null = null;
  private queue: PendingView[] = [];
  offer(p: PendingView) {
    if (this.waiter) { const w = this.waiter; this.waiter = null; w(p); } else this.queue.push(p);
  }
  next(): Promise<PendingView> {
    const q = this.queue.shift();
    if (q) return Promise.resolve(q);
    return new Promise((r) => { this.waiter = r; });
  }
}

export type OpOutcome = { v: unknown } | { e: unknown };
/** 화면이 알려 준 지갑 종류. 모의(Playwright 가 넣은 시험 지갑)·대역(이 브라우저가 만든 키)·지갑(그 밖의 Wallet Standard 지갑) */
export type WalletKind = 'mock' | 'standin' | 'wallet';
export type WalletScope = { role: RoleId; wallet: PublicKey; signer: WalletSigner; kind: WalletKind; channel: Channel; op: Promise<OpOutcome> | null };

export const walletScope = new AsyncLocalStorage<WalletScope>();

/** 지금 요청이 지갑 모드이고 그 역할이면 지갑 자리를 준다(아니면 null → 서버의 시연 키) */
export function walletSignerFor(role: string): Keypair | null {
  const s = walletScope.getStore();
  return s && s.role === role ? (s.signer as unknown as Keypair) : null;
}
export const currentWallet = () => walletScope.getStore() ?? null;
