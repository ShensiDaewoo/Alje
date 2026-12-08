// 지갑 서명 모드(G-025). 서버는 시연 키 모드와 같은 거래를 만들되, 고른 역할의 자리는 화면의 지갑이 서명한다.
//
//   1. 화면이 X-Sign-Mode: wallet, X-Wallet: <공개 키> 로 평소 API(예: POST /api/notes)를 부른다.
//   2. ops.ts 가 거래를 만들어 Chain.send 를 부르면 walletHook 이 잡는다. 수수료는 서버의 수수료 키(walletFeePayer)가 내고
//      먼저 서명한다(부분 서명). 지갑 계정의 SOL 이 모자라면 임대료 보충 이체를 앞에 붙인다(서버 수수료 키가 낸다).
//   3. HTTP 응답은 202 { ok:false, needsSignature: { id, tx(base64), ... } } 이다. op 는 지갑 서명을 기다리며 멈춰 있다.
//   4. 화면의 지갑이 서명해 POST /api/tx/submit { id, tx } 로 돌려준다. 서버는 거래의 내용(메시지)이 자기가 만든 것과
//      바이트까지 같은지 보고(다르면 TxMismatch), 지갑 서명을 검증한 뒤 보낸다. op 가 이어서 돌고 그 결과가 submit 의 응답이 된다.
//      op 가 서명을 또 요구하면 다시 202 다.
//   5. POST /api/tx/cancel { id } 은 지갑이 서명하지 않은 것으로 op 를 끝낸다. 2분 안에 오지 않아도 끝낸다(WalletTimeout).
//
// X-Wallet 은 인증이 아니다(X-Role 과 같다). 체인 거래는 지갑 서명이 있어야 들어가고, 권한은 프로그램이 서명 키로 거절한다.
// 서버 수수료 키는 로컬 검증기(127.0.0.1·localhost)에서만 airdrop 으로 채운다. 다른 RPC(HJ_RPC)에서는 채우지 않는다.
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  Connection, LAMPORTS_PER_SOL, Message, PublicKey, SystemProgram, Transaction, SendTransactionError,
  type Keypair, type TransactionInstruction,
} from '@solana/web3.js';
import { INSTRUCTION_NAMES, PROGRAM_ID, confirmSignature, decodeTxError, disc, ix, type SendResult } from '@hangjeok/lib';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { run } from './ops.ts';
import { Channel, WalletSigner, isWalletSigner, walletScope, type OpOutcome, type PendingView, type WalletKind, type WalletScope } from './walletScope.ts';

const PENDING_MS = 120_000;
/** 지갑 계정의 SOL 이 이보다 적으면 임대료 보충을 붙인다 */
const MIN_WALLET_LAMPORTS = 0.02 * LAMPORTS_PER_SOL;
const TOP_UP_LAMPORTS = 0.05 * LAMPORTS_PER_SOL;

type Pending = {
  view: PendingView; scope: WalletScope; tx: Transaction; message: Buffer; lastValidBlockHeight: number;
  resolve: (r: SendResult) => void; timer: NodeJS.Timeout; context?: string;
};

const isLocal = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url);
export const clusterOf = (url: string) => (isLocal(url) ? 'solana:localnet' : /devnet/.test(url) ? 'solana:devnet' : 'solana:unknown');

const NAMES = new Map<string, string>(INSTRUCTION_NAMES.map((n) => [disc(n).toString('hex'), n]));
function describe(ixs: TransactionInstruction[]): PendingView['instructions'] {
  return ixs.map((i) => {
    if (i.programId.equals(PROGRAM_ID)) return { program: 'hangjeok', name: NAMES.get(i.data.subarray(0, 8).toString('hex')) ?? '?' };
    if (i.programId.equals(SystemProgram.programId)) return { program: 'system', name: i.data.readUInt32LE(0) === 2 ? 'transfer' : 'system' };
    return { program: i.programId.toBase58(), name: '?' };
  });
}

export class WalletTx {
  private pending = new Map<string, Pending>();
  private done = new Set<string>();
  private funding: Promise<void> | null = null;

  constructor(private readonly ctx: Ctx) {
    ctx.chain.walletHook = (ixs, signers, context) => (signers.some(isWalletSigner) ? this.build(ixs, signers, context) : undefined);
    this.ensureTable();
  }

  get feePayer(): Keypair { return this.ctx.keys.get('walletFeePayer'); }

  // ───────── 지갑 회원 이름표(체인 밖) ─────────
  private ensureTable() {
    const st = this.ctx.store;
    st.db.exec(`CREATE TABLE IF NOT EXISTS wallet_members (pubkey TEXT PRIMARY KEY, role_id TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, tx TEXT, ts INTEGER NOT NULL);`);
    st.wipeHooks.push(() => { st.db.exec('DELETE FROM wallet_members;'); this.ctx.walletLabels.clear(); });
    for (const r of st.db.prepare('SELECT pubkey, label FROM wallet_members').all() as { pubkey: string; label: string }[]) this.ctx.walletLabels.set(r.pubkey, r.label);
  }
  members() {
    return this.ctx.store.db.prepare('SELECT pubkey, role_id AS roleId, kind, label, tx, ts FROM wallet_members ORDER BY ts DESC').all() as { pubkey: string; roleId: string; kind: string; label: string; tx: string | null; ts: number }[];
  }

  /** 서버 수수료 키를 채운다. 로컬 검증기에서만 airdrop 한다 */
  async ensureFeePayer() {
    const conn = this.ctx.chain.conn;
    const pk = this.feePayer.publicKey;
    if ((await conn.getBalance(pk, 'confirmed')) >= 2 * LAMPORTS_PER_SOL) return;
    if (!isLocal(this.ctx.cfg.rpcUrl)) {
      fail(503, 'FeePayerUnfunded', `서버 수수료 키(${pk.toBase58()})에 SOL 이 없습니다.`, '로컬 검증기가 아니면 서버가 airdrop 하지 않습니다. 운영자가 직접 채워야 합니다.');
    }
    this.funding ??= (async () => {
      const sig = await conn.requestAirdrop(pk, 100 * LAMPORTS_PER_SOL);
      await confirmSignature(conn, sig);
    })().finally(() => { this.funding = null; });
    await this.funding;
  }

  // ───────── 1~3. 서명 안 한 거래 만들기 ─────────
  private async build(ixs: TransactionInstruction[], signers: Keypair[], context?: string): Promise<SendResult> {
    const scope = walletScope.getStore();
    const wallets = signers.filter(isWalletSigner);
    if (!scope) return { ok: false, error: { code: 'WalletScopeMissing', message: '지갑 서명 모드 요청 밖에서 지갑 자리가 쓰였습니다.' } };
    if (wallets.some((w) => !w.publicKey.equals(scope.wallet))) return { ok: false, error: { code: 'WalletMismatch', message: '이 거래가 요구하는 지갑이 화면의 지갑과 다릅니다.' } };
    const conn = this.ctx.chain.conn;
    let tx: Transaction;
    let topUp = 0;
    let lastValidBlockHeight: number;
    try {
      await this.ensureFeePayer();
      const fee = this.feePayer;
      const pre: TransactionInstruction[] = [];
      if ((await conn.getBalance(scope.wallet, 'confirmed')) < MIN_WALLET_LAMPORTS) {
        topUp = TOP_UP_LAMPORTS;
        pre.push(SystemProgram.transfer({ fromPubkey: fee.publicKey, toPubkey: scope.wallet, lamports: topUp }));
      }
      const bh = await conn.getLatestBlockhash('confirmed');
      lastValidBlockHeight = bh.lastValidBlockHeight;
      tx = new Transaction({ feePayer: fee.publicKey, blockhash: bh.blockhash, lastValidBlockHeight }).add(...pre, ...ixs);
      const real = [fee, ...signers.filter((s) => !isWalletSigner(s))].filter((s, i, a) => a.findIndex((x) => x.publicKey.equals(s.publicKey)) === i);
      tx.partialSign(...real);
    } catch (e) {
      return { ok: false, error: { code: 'WalletBuildFailed', message: `지갑에 보낼 거래를 만들지 못했습니다: ${e instanceof Error ? e.message : e}` } };
    }
    const id = randomUUID();
    const view: PendingView = {
      id, tx: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'),
      wallet: scope.wallet.toBase58(), feePayer: this.feePayer.publicKey.toBase58(), context, topUpLamports: topUp,
      instructions: describe(tx.instructions), expiresAt: Date.now() + PENDING_MS, cluster: clusterOf(this.ctx.cfg.rpcUrl),
    };
    return new Promise<SendResult>((resolve) => {
      const timer = setTimeout(() => this.finish(id, { ok: false, error: { code: 'WalletTimeout', message: '지갑 서명을 2분 안에 받지 못했습니다.', hint: '다시 누르세요.' } }), PENDING_MS);
      timer.unref?.();
      this.pending.set(id, { view, scope, tx, message: tx.serializeMessage(), lastValidBlockHeight, resolve, timer, context });
      scope.channel.offer(view);
    });
  }

  private finish(id: string, r: SendResult): Pending | undefined {
    const p = this.pending.get(id);
    if (!p) return undefined;
    clearTimeout(p.timer);
    this.pending.delete(id);
    this.done.add(id);
    p.resolve(r);
    return p;
  }

  // ───────── HTTP 쪽: op 의 끝이나 다음 서명 요청 중 먼저 오는 것 ─────────
  async relay(scope: WalletScope, res: ServerResponse): Promise<unknown> {
    const r = await Promise.race([
      scope.op!.then((done) => ({ done })),
      scope.channel.next().then((p) => ({ p })),
    ]);
    if ('p' in r) {
      res.writeHead(202, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, needsSignature: r.p }));
      return { handled: true };
    }
    if ('e' in r.done) throw r.done.e;
    return r.done.v;
  }

  /** app.ts 가 모든 경로 처리를 이것으로 감싼다. 지갑 모드가 아니면 그대로 부른다 */
  async wrap(headers: Record<string, string | string[] | undefined>, role: RoleId, res: ServerResponse, fn: () => Promise<unknown>): Promise<unknown> {
    if (String(headers['x-sign-mode'] ?? '') !== 'wallet') return fn();
    let wallet: PublicKey;
    try { wallet = new PublicKey(String(headers['x-wallet'] ?? '')); } catch { return fail(400, 'BadWallet', '지갑 공개 키(X-Wallet)가 이상합니다.', '지갑을 다시 연결하세요.'); }
    const k = String(headers['x-wallet-kind'] ?? 'wallet');
    const kind: WalletKind = k === 'mock' || k === 'standin' ? k : 'wallet';
    const scope: WalletScope = { role, wallet, signer: new WalletSigner(wallet), kind, channel: new Channel(), op: null };
    scope.op = walletScope.run(scope, () => fn().then((v): OpOutcome => ({ v }), (e): OpOutcome => ({ e })));
    return this.relay(scope, res);
  }

  // ───────── 4. 지갑이 서명한 거래 받기 ─────────
  async submit(body: { id?: string; tx?: string }, res: ServerResponse): Promise<unknown> {
    const id = String(body?.id ?? '');
    const p = this.pending.get(id);
    if (!p) {
      if (this.done.has(id)) fail(409, 'TxAlreadySubmitted', '이 서명 요청은 이미 끝났습니다(보냈거나 취소, 시간 초과).', '단추를 다시 누르세요.');
      fail(404, 'TxNotPending', '서버가 만든 서명 요청이 아닙니다.', '서버가 돌려준 거래(needsSignature.id)만 받습니다.');
    }
    let got: Transaction;
    try { got = Transaction.from(Buffer.from(String(body?.tx ?? ''), 'base64')); } catch { return fail(400, 'BadTx', '거래를 풀 수 없습니다(base64 직렬화된 거래).'); }
    const diff = messageDiff(p!, got);
    if (diff) fail(400, 'TxMismatch', `서버가 만든 거래와 내용이 다릅니다: ${diff}`, '지갑이 거래를 바꾸면 받지 않습니다. 단추를 다시 누르세요.');
    const sig = got.signatures.find((s) => s.publicKey.equals(p!.scope.wallet))?.signature;
    if (!sig) fail(400, 'WalletSignatureMissing', '지갑 서명이 없습니다.', '지갑에서 서명한 뒤 보내세요.');
    // 서버가 만든 거래(서버 서명 포함)에 지갑 서명만 옮겨 붙인다. 받은 거래의 다른 서명은 쓰지 않는다
    const final = p!.tx;
    final.addSignature(p!.scope.wallet, Buffer.from(sig!));
    if (!final.verifySignatures(true)) fail(400, 'WalletSignatureInvalid', '지갑 서명이 이 거래 내용에 맞지 않습니다.', '지갑에서 다시 서명하세요.');
    // 보내기 전에 요청을 닫는다(같은 서명 요청을 두 번 보내지 못하게)
    clearTimeout(p!.timer);
    this.pending.delete(id);
    this.done.add(id);
    const r = await this.send(final, p!.lastValidBlockHeight, p!.context);
    p!.resolve(r);
    return this.relay(p!.scope, res);
  }

  async cancel(body: { id?: string; reason?: string }, res: ServerResponse): Promise<unknown> {
    const id = String(body?.id ?? '');
    const p = this.finish(id, { ok: false, error: { code: 'WalletDeclined', message: '지갑에서 서명하지 않았습니다.', hint: body?.reason ? String(body.reason).slice(0, 200) : '다시 누르면 새 서명 요청을 만듭니다.' } });
    if (!p) fail(404, 'TxNotPending', '기다리는 서명 요청이 없습니다.');
    return this.relay(p!.scope, res);
  }

  private async send(tx: Transaction, lastValidBlockHeight: number, context?: string): Promise<SendResult> {
    const conn: Connection = this.ctx.chain.conn;
    let sig: string | undefined;
    try {
      sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' });
      const err = await confirmSignature(conn, sig, lastValidBlockHeight);
      if (err) {
        const got = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
        return { ok: false, tx: sig, error: decodeTxError(new Error(JSON.stringify(err)), got?.meta?.logMessages ?? [], context) };
      }
      return { ok: true, tx: sig, logs: [] };
    } catch (e) {
      let logs: string[] = [];
      if (e instanceof SendTransactionError) logs = (await e.getLogs(conn).catch(() => null)) ?? e.logs ?? [];
      return { ok: false, tx: sig, error: decodeTxError(e, logs, context) };
    }
  }

  // ───────── 지갑을 회원으로 등록(관리자, register_member 그대로) ─────────
  async registerMember(role: RoleId, body: { wallet?: string; roleId?: string; kind?: string }) {
    if (this.ctx.role(role).kind !== 'admin') fail(403, 'RoleNotAllowed', '회원 등록은 매입 금융회사(관리자)가 합니다.', '역할을 매입 금융회사로 바꾸세요.');
    let wallet: PublicKey;
    try { wallet = new PublicKey(String(body?.wallet ?? '')); } catch { return fail(400, 'BadInput', '지갑 공개 키가 이상합니다.'); }
    const t = this.ctx.role(String(body?.roleId ?? ''));
    if (!t.memberRole) fail(400, 'BadInput', '업체, 투자자, 후순위 역할로만 등록합니다.');
    const kind: WalletKind = body?.kind === 'mock' || body?.kind === 'standin' ? body.kind : 'wallet';
    const tag = { mock: '모의 지갑', standin: '대역 키', wallet: '지갑' }[kind];
    const label = `${t.label.replace(/\(합성[^)]*\)/, '')}, ${tag} ${wallet.toBase58().slice(0, 4)}…`;
    const me = this.ctx.signer(role);
    const r = await run(this.ctx, {
      role, action: 'register_member', label: `회원 등록(지갑 공개 키): ${label}`, subject: wallet.toBase58(),
      ixs: [ix.registerMember({ admin: me.publicKey, wallet, role: t.memberRole! })], signers: [me],
    });
    if (r.ok) {
      this.ctx.store.db.prepare('INSERT INTO wallet_members (pubkey, role_id, kind, label, tx, ts) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(pubkey) DO UPDATE SET role_id = excluded.role_id, kind = excluded.kind, label = excluded.label, tx = excluded.tx, ts = excluded.ts')
        .run(wallet.toBase58(), t.id, kind, label, r.tx, Math.floor(Date.now() / 1000));
      this.ctx.walletLabels.set(wallet.toBase58(), label);
    }
    return r;
  }

  async info() {
    const s = await this.ctx.chain.snapshot();
    return {
      feePayer: this.feePayer.publicKey.toBase58(), rpc: this.ctx.cfg.rpcUrl, cluster: clusterOf(this.ctx.cfg.rpcUrl), programId: PROGRAM_ID.toBase58(),
      airdrop: isLocal(this.ctx.cfg.rpcUrl),
      members: this.members().map((m) => ({ ...m, onChain: s.members.has(m.pubkey), active: s.members.get(m.pubkey)?.active ?? false })),
    };
  }
}

/** 받은 거래의 메시지가 서버가 만든 것과 다른 곳을 한국어로(같으면 null). 바이트가 같아야 받는다 */
function messageDiff(p: Pending, got: Transaction): string | null {
  let m: Buffer;
  try { m = got.serializeMessage(); } catch { return '메시지를 직렬화할 수 없습니다'; }
  if (m.equals(p.message)) return null;
  const a = Message.from(p.message);
  let b: Message;
  try { b = Message.from(m); } catch { return '메시지를 풀 수 없습니다'; }
  if (!a.accountKeys[0].equals(b.accountKeys[0])) return '수수료 내는 키가 다릅니다';
  if (a.recentBlockhash !== b.recentBlockhash) return '블록해시가 다릅니다';
  if (a.instructions.length !== b.instructions.length) return `명령 수가 다릅니다(${a.instructions.length} → ${b.instructions.length})`;
  const keyA = (i: number) => a.accountKeys[i]?.toBase58(), keyB = (i: number) => b.accountKeys[i]?.toBase58();
  for (let i = 0; i < a.instructions.length; i++) {
    const x = a.instructions[i], y = b.instructions[i];
    if (keyA(x.programIdIndex) !== keyB(y.programIdIndex)) return `명령 ${i + 1}의 프로그램이 다릅니다`;
    if (x.data !== y.data) return `명령 ${i + 1}의 데이터가 다릅니다`;
    if (x.accounts.length !== y.accounts.length || x.accounts.some((k, j) => keyA(k) !== keyB(y.accounts[j]))) return `명령 ${i + 1}의 계정 목록이 다릅니다`;
  }
  if (a.header.numRequiredSignatures !== b.header.numRequiredSignatures || a.header.numReadonlySignedAccounts !== b.header.numReadonlySignedAccounts
    || a.header.numReadonlyUnsignedAccounts !== b.header.numReadonlyUnsignedAccounts) return '서명, 쓰기 표시가 다릅니다';
  return '메시지 바이트가 다릅니다';
}

type RouteFn = (method: string, pattern: string, h: (r: { body: any; role: RoleId; res: ServerResponse }) => Promise<unknown>) => void;
export function walletRoutes(route: RouteFn, w: WalletTx, notSeeding: () => void, tx: (r: unknown) => unknown) {
  route('GET', '/api/wallet/info', async () => w.info());
  route('POST', '/api/wallet/members', async (r) => { notSeeding(); return tx(await w.registerMember(r.role, r.body ?? {})); });
  route('POST', '/api/tx/submit', async (r) => w.submit(r.body ?? {}, r.res));
  route('POST', '/api/tx/cancel', async (r) => w.cancel(r.body ?? {}, r.res));
}
