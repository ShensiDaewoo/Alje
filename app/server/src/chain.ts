// 체인 읽기·쓰기. 프로그램 계정을 종류별로 한 번에 읽어 짧게 기억해 두고(스냅숏), 거래를 보내면 지운다.
import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, type Keypair, type TransactionInstruction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getMint } from '@solana/spl-token';
import bs58 from 'bs58';
import {
  ACCOUNT_DISC, CONFIG, FEE, PROGRAM_ID, RESERVE, SHARE, TOKEN, VAULT, decodeAccount, sendTx,
  type AccountTypes, type Config, type Group, type JuniorPosition, type Member, type Note, type PairRecord, type Permit,
  type PortCall, type SendResult, type SupplierReserve, type Vessel,
} from '@hangjeok/lib';

export type Snapshot = {
  at: number;
  now: number;
  config: Config | null;
  notes: Map<string, Note>;
  vessels: Map<string, Vessel>;
  calls: PortCall[];
  groups: Map<string, Group>;
  permits: Map<string, Permit>;
  sres: Map<string, SupplierReserve>;
  pairs: PairRecord[];
  members: Map<string, Member>;
  juniors: Map<string, JuniorPosition>;
  vaults: { vault: bigint; reserve: bigint; fee: bigint; shareSupply: bigint };
};

const hex = (b: Buffer) => b.toString('hex');

export class Chain {
  readonly conn: Connection;
  private snap: Snapshot | null = null;
  private pending: Promise<Snapshot> | null = null;
  /** 거래가 들어갈 때마다 부른다(SSE 알림 등) */
  onSent: ((r: SendResult) => void) | null = null;
  /** 지갑 서명 모드: 서명자에 지갑 자리가 있으면 서명 안 한 거래를 화면으로 돌려주고 지갑 서명을 기다린다(walletTx.ts). 아니면 undefined */
  walletHook: ((ixs: TransactionInstruction[], signers: Keypair[], context?: string) => Promise<SendResult> | undefined) | null = null;

  constructor(readonly rpcUrl: string) {
    this.conn = new Connection(rpcUrl, { commitment: 'confirmed', disableRetryOnRateLimit: true });
  }

  /** 체인 시각(Clock sysvar 의 unix_timestamp) */
  async now(): Promise<number> {
    const info = await this.conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY, 'confirmed');
    if (!info) return Math.floor(Date.now() / 1000);
    return Number(Buffer.from(info.data).readBigInt64LE(32));
  }

  async up(): Promise<boolean> {
    try { await this.conn.getVersion(); return true; } catch { return false; }
  }

  async programDeployed(): Promise<boolean> {
    try { return Boolean((await this.conn.getAccountInfo(PROGRAM_ID, 'confirmed'))?.executable); } catch { return false; }
  }

  async genesisHash(): Promise<string> { return this.conn.getGenesisHash(); }

  async config(): Promise<Config | null> {
    const info = await this.conn.getAccountInfo(CONFIG, 'confirmed');
    return info ? decodeAccount('Config', info.data) : null;
  }

  async account<K extends keyof AccountTypes>(name: K, addr: PublicKey): Promise<AccountTypes[K] | null> {
    const info = await this.conn.getAccountInfo(addr, 'confirmed');
    if (!info || !info.owner.equals(PROGRAM_ID)) return null;
    try { return decodeAccount(name, info.data); } catch { return null; }
  }

  async exists(addr: PublicKey): Promise<boolean> { return (await this.conn.getAccountInfo(addr, 'confirmed')) !== null; }

  private async all<K extends keyof AccountTypes>(name: K): Promise<AccountTypes[K][]> {
    const rows = await this.conn.getProgramAccounts(PROGRAM_ID, {
      commitment: 'confirmed',
      filters: [{ memcmp: { offset: 0, bytes: bs58.encode(ACCOUNT_DISC[name]) } }],
    });
    const out: AccountTypes[K][] = [];
    for (const r of rows) { try { out.push(decodeAccount(name, r.account.data)); } catch { /* 배치가 다른 옛 계정은 건너뛴다 */ } }
    return out;
  }

  async tokenBalance(addr: PublicKey): Promise<bigint> {
    try { return BigInt((await this.conn.getTokenAccountBalance(addr, 'confirmed')).value.amount); } catch { return 0n; }
  }

  async tokenFrozen(addr: PublicKey): Promise<boolean | null> {
    const info = await this.conn.getParsedAccountInfo(addr, 'confirmed').catch(() => null);
    const d = info?.value?.data as { parsed?: { info?: { state?: string } } } | undefined;
    const st = d?.parsed?.info?.state;
    return st ? st === 'frozen' : null;
  }

  async shareSupply(): Promise<bigint> {
    try { return (await getMint(this.conn, SHARE, 'confirmed', TOKEN)).supply; } catch { return 0n; }
  }

  ata(owner: PublicKey, mint: PublicKey): PublicKey { return getAssociatedTokenAddressSync(mint, owner, false, TOKEN); }

  invalidate() { this.snap = null; }

  /** 프로그램 계정 전부(짧게 기억한다. 거래를 보내면 지운다) */
  async snapshot(maxAgeMs = 1500): Promise<Snapshot> {
    if (this.snap && Date.now() - this.snap.at < maxAgeMs) return this.snap;
    if (this.pending) return this.pending;
    this.pending = this.load().finally(() => { this.pending = null; });
    this.snap = await this.pending;
    return this.snap;
  }

  private async load(): Promise<Snapshot> {
    const [now, config, notes, vessels, calls, groups, permits, sres, pairs, members, juniors, vault, reserve, fee, shareSupply] = await Promise.all([
      this.now(), this.config(), this.all('Note'), this.all('Vessel'), this.all('PortCall'), this.all('Group'), this.all('Permit'),
      this.all('SupplierReserve'), this.all('PairRecord'), this.all('Member'), this.all('JuniorPosition'),
      this.tokenBalance(VAULT), this.tokenBalance(RESERVE), this.tokenBalance(FEE), this.shareSupply(),
    ]);
    return {
      at: Date.now(), now, config,
      notes: new Map(notes.map((n) => [hex(n.fingerprint), n])),
      vessels: new Map(vessels.map((v) => [hex(v.vkey), v])),
      calls,
      groups: new Map(groups.map((g) => [hex(g.groupKey), g])),
      permits: new Map(permits.map((p) => [hex(p.permitKey), p])),
      sres: new Map(sres.map((s) => [s.supplier.toBase58(), s])),
      pairs,
      members: new Map(members.map((m) => [m.wallet.toBase58(), m])),
      juniors: new Map(juniors.map((j) => [j.owner.toBase58(), j])),
      vaults: { vault, reserve, fee, shareSupply },
    };
  }

  /** 거래를 보낸다. 실패는 던지지 않고 { ok:false, error } 로 돌려준다 */
  async send(ixs: TransactionInstruction[], signers: Keypair[], context?: string): Promise<SendResult> {
    const r = await (this.walletHook?.(ixs, signers, context) ?? sendTx(this.conn, ixs, signers, { context }));
    this.invalidate();
    this.onSent?.(r);
    return r;
  }

  /** 체인 시각이 ts 를 넘을 때까지 기다린다 */
  async waitUntil(ts: number, timeoutMs = 120_000): Promise<number> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const n = await this.now();
      if (n > ts) return n;
      if (Date.now() > until) throw new Error(`체인 시각이 ${ts} 를 넘지 않았다(지금 ${n})`);
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

export const pairOf = (s: Snapshot, supplier: PublicKey, group: Buffer): PairRecord | undefined =>
  s.pairs.find((p) => p.supplier.equals(supplier) && p.groupKey.equals(group));

export { hex };
