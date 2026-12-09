// 공용 등록부 시연(programs/registry, 설계 시연). 합성 매입 금융회사 둘(목록에 있음)과 목록에 없는 키 하나로
// 같은 송장 지문을 잡아 보인다. 먼저 잡은 쪽만 되고(둘째는 계정이 이미 있어 거절), 목록에 없는 키는 NotFinancier 로 거절된다.
// 이 등록부는 알제의 선지급과 이어져 있지 않다(알제의 advance 는 등록부를 부르지 않는다. 연결은 설계).
import { LAMPORTS_PER_SOL, SystemProgram, type Keypair } from '@solana/web3.js';
import { registry as R } from '@hangjeok/lib';
import type { RegistryActorId, RegistryInput, RegistryView, TxResult } from '../../shared/types.ts';
import { hex } from './chain.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { HEX64 } from './ops.ts';
import type { Log } from './validator.ts';

export const ACTORS: { id: RegistryActorId; key: string; label: string; listed: boolean }[] = [
  { id: 'fin1', key: 'registry-fin1', label: '합성 매입 금융회사 1', listed: true },
  { id: 'fin2', key: 'registry-fin2', label: '합성 매입 금융회사 2', listed: true },
  { id: 'outsider', key: 'registry-outsider', label: '목록에 없는 키(합성)', listed: false },
];
const actorKey = (ctx: Ctx, id: RegistryActorId): Keypair => ctx.keys.get(ACTORS.find((a) => a.id === id)!.key);

async function loaded(ctx: Ctx): Promise<boolean> {
  try { return Boolean((await ctx.chain.conn.getAccountInfo(R.REGISTRY_PROGRAM_ID, 'confirmed'))?.executable); } catch { return false; }
}

/** 등록부 설정(회원 금융회사 목록)을 만든다. 등록부가 검증기에 없으면 아무것도 하지 않는다. 몇 번 불러도 된다 */
export async function ensureRegistry(ctx: Ctx, log: Log): Promise<void> {
  if (!(await loaded(ctx))) { log('공용 등록부 프로그램이 검증기에 없다(등록부 시연은 막힌다)'); return; }
  const conn = ctx.chain.conn;
  const admin = ctx.keys.admin;
  const tops = [];
  for (const a of ACTORS) {
    const pk = actorKey(ctx, a.id).publicKey;
    if ((await conn.getBalance(pk, 'confirmed')) < LAMPORTS_PER_SOL / 2) {
      tops.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: pk, lamports: 2 * LAMPORTS_PER_SOL }));
    }
  }
  if (tops.length) await ctx.chain.send(tops, [admin]);
  const info = await conn.getAccountInfo(R.REGISTRY_CONFIG, 'confirmed');
  const want = ACTORS.filter((a) => a.listed).map((a) => actorKey(ctx, a.id).publicKey);
  if (info) {
    const c = R.decodeRegistryConfig(info.data);
    if (c.financiers.length === want.length && want.every((w) => c.financiers.some((f) => f.equals(w)))) return;
    if (!c.admin.equals(admin.publicKey)) { log('등록부 설정의 관리자가 서버의 운영자 키가 아니다(목록을 바꾸지 않는다)'); return; }
  }
  const r = await ctx.chain.send([R.setFinanciers({ admin: admin.publicKey, financiers: want })], [admin], 'registry_set_financiers');
  if (!r.ok) { log(`등록부 설정 실패: ${r.error.code} ${r.error.message}`); return; }
  ctx.store.audit({ ts: await ctx.chain.now(), fp: null, subject: 'registry', role: 'admin', action: 'registry_set_financiers', label: '공용 등록부 회원 금융회사 목록: 합성 금융회사 1, 2', tx: r.tx, ok: 1, error: null });
  log('공용 등록부: 회원 금융회사 목록(합성 금융회사 1, 2)');
}

export async function registryView(ctx: Ctx): Promise<RegistryView> {
  const actors = ACTORS.map((a) => ({ id: a.id, label: a.label, pubkey: actorKey(ctx, a.id).publicKey.toBase58(), listed: a.listed }));
  const base = { programId: R.REGISTRY_PROGRAM_ID.toBase58(), actors, claims: [], candidates: [] };
  if (!(await loaded(ctx))) {
    return { ...base, loaded: false, note: '검증기에 공용 등록부 프로그램이 올라가 있지 않습니다. `cargo build-sbf --arch v3 --manifest-path programs/registry/Cargo.toml --sbf-out-dir app/.data/sbf` 로 구운 뒤 서버를 다시 띄우세요(원장을 새로 시작합니다).' };
  }
  const conn = ctx.chain.conn;
  const cfgInfo = await conn.getAccountInfo(R.REGISTRY_CONFIG, 'confirmed');
  const cfg = cfgInfo ? R.decodeRegistryConfig(cfgInfo.data) : null;
  const s = await ctx.chain.snapshot();
  const noteLabel = (fp: string) => {
    const n = s.notes.get(fp);
    if (!n) return undefined;
    const v = ctx.store.vessel(hex(n.vesselKey));
    return `${v?.name ?? '배'}, 송장 ${n.line}, 액면 $${(Number(n.face) / 1e6).toLocaleString('en-US')}(합성)`;
  };
  const rows = await conn.getProgramAccounts(R.REGISTRY_PROGRAM_ID, { commitment: 'confirmed' });
  const claims: RegistryView['claims'] = [];
  const claimed = new Set<string>();
  for (const r of rows) {
    if (r.pubkey.equals(R.REGISTRY_CONFIG)) continue;
    let c: R.RegistryClaim;
    try { c = R.decodeRegistryClaim(r.account.data); } catch { continue; }
    // 계정 주소에서 지문을 되찾을 수 없으므로 후보 지문의 PDA 와 맞춰 본다
    const fp = [...s.notes.keys()].find((f) => R.claimPda(Buffer.from(f, 'hex')).equals(r.pubkey)) ?? ctx.store.getMeta(`registry:${r.pubkey.toBase58()}`);
    if (fp) claimed.add(fp);
    const who = ACTORS.find((a) => actorKey(ctx, a.id).publicKey.equals(c.financier));
    claims.push({ fingerprint: fp ?? '', financier: c.financier.toBase58(), financierLabel: who?.label, claimedTs: Number(c.claimedTs), noteLabel: fp ? noteLabel(fp) : undefined });
  }
  const candidates = [...s.notes.values()].sort((a, b) => Number(b.deliveryTs - a.deliveryTs))
    .map((n) => hex(n.fingerprint)).map((fp) => ({ fingerprint: fp, label: `${noteLabel(fp)}${claimed.has(fp) ? ', 잡힘' : ''}` }));
  return {
    ...base, loaded: true, admin: cfg?.admin.toBase58() ?? null,
    actors: actors.map((a) => ({ ...a, listed: cfg ? cfg.financiers.some((f) => f.toBase58() === a.pubkey) : a.listed })),
    claims: claims.sort((a, b) => b.claimedTs - a.claimedTs), candidates,
  };
}

async function send(ctx: Ctx, role: RoleId, action: 'claim' | 'release', body: RegistryInput): Promise<TxResult> {
  const a = ACTORS.find((x) => x.id === body?.actor);
  if (!a) fail(400, 'BadInput', "actor 는 'fin1' | 'fin2' | 'outsider' 입니다.");
  const fp = String(body?.fingerprint ?? '').toLowerCase();
  if (!HEX64.test(fp)) fail(400, 'BadInput', '송장 지문은 64자 16진수입니다.');
  if (!(await loaded(ctx))) fail(503, 'RegistryNotLoaded', '검증기에 공용 등록부 프로그램이 없습니다.', '등록부를 구운 뒤 서버를 다시 띄우세요.');
  const kp = actorKey(ctx, a!.id);
  const fpb = Buffer.from(fp, 'hex');
  const ixn = action === 'claim' ? R.claim({ financier: kp.publicKey, fingerprint: fpb }) : R.release({ financier: kp.publicKey, fingerprint: fpb });
  const r = await ctx.chain.send([ixn], [kp], `registry_${action}`);
  const label = `공용 등록부 ${action === 'claim' ? '잡기' : '놓기'}(${a!.label}, 지문 ${fp.slice(0, 8)}…)`;
  let out: TxResult;
  if (r.ok) {
    out = { ok: true, tx: r.tx };
    if (action === 'claim') ctx.store.setMeta(`registry:${R.claimPda(fpb).toBase58()}`, fp);
  } else {
    const e = R.registryErrorFromLogs(r.error.logs ?? []) ?? (r.error.code === 'AlreadyInUse' ? R.registryErrorFromLogs(['already in use']) : null);
    out = { ok: false, error: e ? { ...e, logs: r.error.logs } : r.error };
  }
  ctx.store.audit({
    ts: await ctx.chain.now(), fp: null, subject: 'registry', role, action: `registry_${action}`, label, tx: r.tx ?? null, ok: out.ok ? 1 : 0,
    error: out.ok ? null : JSON.stringify({ ...out.error, logs: out.error.logs?.slice(-12) }),
  });
  ctx.emit({ type: 'tx' });
  return out;
}
export const claim = (ctx: Ctx, role: RoleId, body: RegistryInput) => send(ctx, role, 'claim', body);
export const release = (ctx: Ctx, role: RoleId, body: RegistryInput) => send(ctx, role, 'release', body);
