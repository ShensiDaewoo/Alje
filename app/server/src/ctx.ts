// 서버 한 벌의 상태: 설정, 체인, 저장소, 키, 알림. 경로 처리와 합성 자료 넣기가 같이 쓴다.
import { EventEmitter } from 'node:events';
import { PublicKey, type Keypair } from '@solana/web3.js';
import { apiErrorFor, type ApiErrorShape } from '@hangjeok/lib';
import type { AppConfig } from './config.ts';
import { Chain } from './chain.ts';
import { Store } from './store.ts';
import { Keys, ROLE_DEFS, roleDef, type RoleDef, type RoleId } from './keys.ts';
import type { ValidatorHandle } from './validator.ts';
import { currentWallet, walletSignerFor } from './walletScope.ts';

export type ServerEvent = { type: 'note' | 'pool' | 'vessel' | 'tx' | 'changed' | 'seed'; fp?: string; key?: string; message?: string };

/** 경로 처리에서 던지는 오류. HTTP 상태와 ApiError 모양을 함께 갖는다 */
export class HttpError extends Error {
  constructor(readonly status: number, readonly error: ApiErrorShape) { super(error.message); }
}
export const fail = (status: number, code: string, message: string, hint?: string): never => {
  throw new HttpError(status, { code, message, hint });
};
/** 프로그램 오류 표에서 이름으로 찾아 던진다(거래를 보내기 전에 알 수 있는 것) */
export const failProgram = (status: number, code: string, extra: Partial<ApiErrorShape> = {}): never => {
  throw new HttpError(status, { ...apiErrorFor(code), ...extra });
};

export class Ctx {
  readonly chain: Chain;
  readonly store: Store;
  readonly keys: Keys;
  readonly events = new EventEmitter();
  secondsPerDay: number;
  mint: PublicKey | null = null;
  /** 합성 자료를 넣는 중이면 그 단계 이름 */
  seeding: string | null = null;
  seedError: string | null = null;
  seeded = false;
  validator: ValidatorHandle | null = null;

  constructor(readonly cfg: AppConfig) {
    this.chain = new Chain(cfg.rpcUrl);
    this.store = new Store(cfg.dataDir);
    this.keys = new Keys(cfg.dataDir);
    this.secondsPerDay = cfg.secondsPerDay;
    this.events.setMaxListeners(200);
  }

  emit(ev: ServerEvent) { this.events.emit('event', ev); }

  roleDefs(): RoleDef[] { return ROLE_DEFS; }
  role(id: string): RoleDef {
    const r = roleDef(id);
    if (!r) fail(400, 'UnknownRole', `모르는 역할입니다: ${id}`, 'X-Role 머리글에 /api/roles 의 id 를 넣으세요.');
    return r!;
  }
  /** 역할의 서명 키(공개 역할은 외부인 시험 키). 지갑 서명 모드 요청이면 그 역할 자리에 지갑 자리(비밀 키 없음)가 온다(walletScope.ts) */
  signer(id: RoleId): Keypair { return walletSignerFor(id) ?? this.keys.role(id); }
  pubkey(id: RoleId): PublicKey { return this.signer(id).publicKey; }
  /** 공개 키 → 역할(서버가 가진 키이거나, 지금 요청의 지갑일 때) */
  roleOf(pk: PublicKey | string): RoleDef | undefined {
    const s = typeof pk === 'string' ? pk : pk.toBase58();
    const w = currentWallet();
    if (w && w.wallet.toBase58() === s) return ROLE_DEFS.find((r) => r.id === w.role);
    return ROLE_DEFS.find((r) => this.keys.role(r.id).publicKey.toBase58() === s);
  }
  /** 관리자가 회원으로 등록한 지갑의 이름표(walletTx.ts 가 채운다) */
  readonly walletLabels = new Map<string, string>();
  label(pk: PublicKey | string): string | undefined {
    const s = typeof pk === 'string' ? pk : pk.toBase58();
    return this.walletLabels.get(s) ?? this.roleOf(pk)?.label;
  }

  usdMint(): PublicKey {
    if (!this.mint) fail(503, 'NotReady', '아직 시연 준비가 끝나지 않았습니다(달러 토큰이 없습니다).', '잠시 뒤 다시 하세요.');
    return this.mint!;
  }
  usdAta(owner: PublicKey): PublicKey { return this.chain.ata(owner, this.usdMint()); }
}
