// 공개·투자자 화면이 더 쓰는 것: 출항 서명(attest_departure), 합성 공개 입항 기록 넣기(시연), 입항 경보(ArrivalAlert 이벤트),
// 풀의 후순위 예치와 준비금 적립 나누기, 값 0인 지분 정리(write_down_worthless), 실제 기록 한 줄(시연선 V-01, 체류 시간만).
// 규칙은 프로그램이 판단한다. 여기서는 거래를 만들고, 체인 계정과 거래 기록에서 값을 읽는다.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicKey, type Keypair, type VersionedTransactionResponse } from '@solana/web3.js';
import { PROGRAM_ID, RESERVE, SHARE, arrivalAlertsFromLogs, callPda, disc, ix } from '@hangjeok/lib';
import type { ArrivalAlertView, PoolExtra, PublicCallInput, RealRecord, TxResult, WriteDownInput } from '../../shared/types.ts';
import { hex } from './chain.ts';
import { REPO_ROOT } from './config.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { HEX64, run } from './ops.ts';
import { money, navFull } from './views.ts';
import { assertNotRealVessel } from './sources.ts';

const kindOf = (ctx: Ctx, role: RoleId) => ctx.role(role).kind;
/** 운영자는 입항 기록 대조 자리(0)의 키로 서명한다(ops.ts 와 같은 규칙) */
const attestorKey = (ctx: Ctx, role: RoleId): Keypair => ctx.signer(role);
const vkeyOf = (ctx: Ctx, k: string) => {
  const key = (ctx.store.vesselByAny(k)?.key ?? k).toLowerCase();
  if (!HEX64.test(key)) fail(400, 'BadInput', '배 지문은 64자 16진수입니다.');
  return key;
};
const SYN_SOURCE = 'PORT-MIS 공개 자료 칸(합성 행)';

// ───────────── 출항 ─────────────
/** 출항 서명. 시각은 공개 입항 기록의 출항 시각(없으면 본문의 departure). 운영자는 자리 0, 심사 담당은 자기 자리 */
export async function attestDeparture(ctx: Ctx, role: RoleId, key: string, body: { arrival?: number; departure?: number }): Promise<TxResult> {
  const k = kindOf(ctx, role);
  if (k !== 'operator' && k !== 'attestor') fail(403, 'RoleNotAllowed', '출항 서명은 운영자(자리 0)나 심사 담당이 합니다.', '화면 위에서 역할을 바꾸세요.');
  const vkey = vkeyOf(ctx, key);
  const arrival = Math.floor(Number(body?.arrival));
  if (!Number.isFinite(arrival) || arrival <= 0) fail(400, 'BadInput', 'arrival(입항 시각, unix 초)이 필요합니다.');
  const pr = ctx.store.publicCalls(vkey).find((p) => p.arrival === arrival);
  const departure = Math.floor(Number(body?.departure ?? pr?.departure ?? NaN));
  if (!Number.isFinite(departure) || departure <= 0) {
    fail(409, 'NoPublicDeparture', '공개 입항 기록에 출항 시각이 아직 없습니다(정박 중).', '공개 기록에 출항 시각이 들어온 뒤 그 시각과 맞춰 서명합니다.');
  }
  const signer = attestorKey(ctx, role);
  const seat = ctx.role(role).attestorIndex;
  const r = await run(ctx, {
    role, action: 'attest_departure', label: `출항 확인 서명(자리 ${seat ?? '?'}, 출항 ${new Date(departure * 1000).toISOString().slice(0, 16)}Z)`,
    ixs: [ix.attestDeparture({ attestor: signer.publicKey, vesselKey: Buffer.from(vkey, 'hex'), arrival, departure })], signers: [signer], subject: vkey,
  });
  ctx.emit({ type: 'vessel', key: vkey });
  return r;
}

/** 운영자(시연): 합성 공개 입항 기록 한 줄을 넣거나(지금 − 1시간 입항), 있는 줄에 출항 시각을 넣는다. 체인에는 아무것도 보내지 않는다 */
export async function addPublicCall(ctx: Ctx, role: RoleId, key: string, body: PublicCallInput) {
  if (kindOf(ctx, role) !== 'operator') fail(403, 'RoleNotAllowed', '공개 입항 기록을 들여오는 일은 운영자(자리 0)가 합니다.', '운영자 역할로 바꾸세요.');
  const vkey = vkeyOf(ctx, key);
  const row = ctx.store.vessel(vkey);
  if (!row) fail(404, 'VesselNotFound', '그런 배가 없습니다.');
  assertNotRealVessel(ctx, vkey); // 실제 공개 기록으로 들어온 배에는 합성 줄을 넣지 않는다(RealVesselSynthetic)
  const s = await ctx.chain.snapshot(0);
  const now = s.now;
  const pub = ctx.store.publicCalls(vkey);
  if (body?.kind === 'departure') {
    const arrival = Math.floor(Number(body.arrival));
    const pr = pub.find((p) => p.arrival === arrival);
    if (!pr) fail(404, 'NoPublicRecord', '그 입항 시각의 공개 기록 줄이 없습니다.');
    if (pr!.departure) fail(409, 'AlreadyHasDeparture', '이 줄에는 이미 출항 시각이 있습니다.');
    const departure = Math.min(arrival + 20 * 3600, now - 60);
    if (departure < arrival) fail(409, 'TooSoon', '입항한 지 1분이 안 됐습니다. 조금 뒤 다시 하세요.');
    ctx.store.upsertPublicCall({ ...pr!, departure });
    ctx.emit({ type: 'vessel', key: vkey });
    return { ok: true, tx: '', arrival, departure, message: '합성 공개 기록 줄에 출항 시각을 넣었습니다(체인 밖).' };
  }
  // 새 입항: 마지막 확정 입항보다 최소 간격(설정 min_call_gap, 실제 시간) 뒤여야 프로그램이 받는다
  const gap = s.config?.minCallGap ?? 6 * 3600;
  const newest = Math.max(0, ...(s.vessels.get(vkey)?.recentArrivals ?? []).map(Number), ...pub.map((p) => p.arrival));
  const arrival = now - 3600;
  if (newest && arrival < newest + gap) {
    fail(409, 'TooSoon', `마지막 입항에서 ${Math.round(gap / 3600)}시간(실제 시간)이 지나야 새 입항을 받습니다.`, '시연 자료의 입항 간격을 확인하세요.');
  }
  ctx.store.upsertPublicCall({ vessel_key: vkey, arrival, departure: null, entry_no: `2026-SYN-${row!.label}-${pub.length + 1}`, berth: '신선대 3선석(합성)', source: SYN_SOURCE });
  ctx.emit({ type: 'vessel', key: vkey });
  return { ok: true, tx: '', arrival, message: '합성 공개 입항 기록 한 줄을 넣었습니다(체인 밖). 입항 확인 서명은 배 심사 화면에서 합니다.' };
}

// ───────────── 입항 경보 ─────────────
const alertCache = new Map<string, ArrivalAlertView | null>();

/** 입항 경보: 입항 확정 때 연체가 남아 있던 기항마다 그 거래 로그의 ArrivalAlert 이벤트를 읽는다(못 찾으면 기항 계정 값) */
export async function arrivalAlerts(ctx: Ctx, vessel?: string | null): Promise<ArrivalAlertView[]> {
  const s = await ctx.chain.snapshot();
  const want = vessel ? vkeyOf(ctx, vessel) : null;
  const calls = s.calls.filter((pc) => pc.overdueAtArrival > 0 && (!want || hex(pc.vkey) === want));
  const out: ArrivalAlertView[] = [];
  for (const pc of calls) {
    const vkey = hex(pc.vkey);
    const pda = callPda(pc.vkey, pc.arrival);
    const id = pda.toBase58();
    let a = alertCache.get(id);
    if (a === undefined) {
      a = null;
      const sigs = await ctx.chain.conn.getSignaturesForAddress(pda, { limit: 50 }, 'confirmed').catch(() => []);
      for (const sg of sigs.filter((x) => !x.err)) {
        const t = await ctx.chain.conn.getTransaction(sg.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
        const ev = arrivalAlertsFromLogs(t?.meta?.logMessages ?? []).find((e) => e.vesselKey.equals(pc.vkey) && e.arrival === pc.arrival);
        if (ev) {
          a = { vesselKey: vkey, arrival: Number(ev.arrival), overdueOpen: ev.overdueOpen, outstanding: money(ev.outstanding), tx: sg.signature, source: 'event' };
          break;
        }
      }
      if (a) alertCache.set(id, a);
    }
    out.push({ ...(a ?? { vesselKey: vkey, arrival: Number(pc.arrival), overdueOpen: pc.overdueAtArrival, outstanding: money(pc.outstandingAtArrival), source: 'account' as const }),
      vesselName: ctx.store.vessel(vkey)?.name });
  }
  return out.sort((x, y) => y.arrival - x.arrival);
}

// ───────────── 풀: 후순위 예치와 준비금 적립 ─────────────
type Flow = { kind: 'dep' | 'wd' | 'other'; amount: bigint };
const flowCache = new Map<string, Flow>();
const D_JDEP = disc('junior_deposit');
const D_JWD = disc('junior_withdraw');

function flowOf(t: VersionedTransactionResponse): Flow {
  const msg = t.transaction.message;
  const keys = msg.staticAccountKeys;
  const resIdx = keys.findIndex((k) => k.equals(RESERVE));
  const bal = (arr?: { accountIndex: number; uiTokenAmount: { amount: string } }[] | null) =>
    BigInt((arr ?? []).find((b) => b.accountIndex === resIdx)?.uiTokenAmount.amount ?? '0');
  for (const ci of msg.compiledInstructions) {
    if (!keys[ci.programIdIndex]?.equals(PROGRAM_ID)) continue;
    const data = Buffer.from(ci.data);
    if (data.subarray(0, 8).equals(D_JDEP)) return { kind: 'dep', amount: data.readBigUInt64LE(8) };
    if (data.subarray(0, 8).equals(D_JWD)) return { kind: 'wd', amount: bal(t.meta?.preTokenBalances) - bal(t.meta?.postTokenBalances) };
  }
  return { kind: 'other', amount: 0n };
}

/** 후순위 예치·인출 합을 체인 거래 기록(준비금 금고를 건드린 거래)에서 센다. 나머지는 장부와의 차이로 계산한다 */
async function juniorFlows(ctx: Ctx): Promise<{ dep: bigint; wd: bigint; txs: number }> {
  const conn = ctx.chain.conn;
  const sigs: string[] = [];
  let before: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page = await conn.getSignaturesForAddress(RESERVE, { limit: 1000, before }, 'confirmed');
    sigs.push(...page.filter((p) => !p.err).map((p) => p.signature));
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  const todo = sigs.filter((sg) => !flowCache.has(sg));
  for (let i = 0; i < todo.length; i += 50) {
    const chunk = todo.slice(i, i + 50);
    const txs = await conn.getTransactions(chunk, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    txs.forEach((t, j) => { if (t && !t.meta?.err) flowCache.set(chunk[j], flowOf(t)); });
  }
  let dep = 0n, wd = 0n;
  for (const sg of sigs) {
    const f = flowCache.get(sg);
    if (f?.kind === 'dep') dep += f.amount;
    if (f?.kind === 'wd') wd += f.amount;
  }
  return { dep, wd, txs: sigs.length };
}

export async function poolExtra(ctx: Ctx): Promise<PoolExtra> {
  const s = await ctx.chain.snapshot();
  const c = s.config;
  if (!c) return fail(503, 'NotReady', '설정 계정이 아직 없습니다.');
  const flows = await juniorFlows(ctx);
  const net = c.juniorCash - flows.dep + flows.wd;
  const nav = navFull(c);
  const rows: PoolExtra['writeDown']['rows'] = [];
  for (const j of s.juniors.values()) {
    const owner = j.owner.toBase58();
    // 프로그램이 보는 순서: 값이 남았나(BadStatus) → 지분이 있나(ZeroAmount)
    const why = c.juniorCash > 0n ? { code: 'BadStatus', reason: `공동 준비금(장부) $${(Number(c.juniorCash) / 1e6).toLocaleString('en-US')}가 남아 있습니다. 0일 때만 정리합니다.` }
      : j.shares === 0n ? { code: 'ZeroAmount', reason: '정리할 지분이 없습니다.' } : null;
    rows.push({ kind: 'junior', owner, label: ctx.label(owner), shares: j.shares.toString(), enabled: !why, ...(why ?? {}) });
  }
  for (const r of ctx.roleDefs().filter((d) => d.kind === 'investor')) {
    const owner = ctx.pubkey(r.id);
    const bal = await ctx.chain.tokenBalance(ctx.chain.ata(owner, SHARE));
    const why = nav > 0n ? { code: 'BadStatus', reason: `순자산(풀 현금 + 나가 있는 원금) $${(Number(nav) / 1e6).toLocaleString('en-US')}가 남아 있습니다. 0일 때만 정리합니다.` }
      : bal === 0n ? { code: 'ZeroAmount', reason: '정리할 지분이 없습니다.' } : null;
    rows.push({ kind: 'senior', owner: owner.toBase58(), label: r.label, shares: bal.toString(), enabled: !why, ...(why ?? {}) });
  }
  // 집중도(설계 한도 상위 5곳 30%는 프로그램에 없다. 화면 경고용으로만 센다)
  const outs = [...s.groups.values()].map((g) => g.outstanding).filter((x) => x > 0n).sort((a, b) => (b > a ? 1 : -1));
  const top5 = outs.slice(0, 5).reduce((a, b) => a + b, 0n);
  return {
    junior: {
      juniorCash: money(c.juniorCash), deposited: money(flows.dep), withdrawn: money(flows.wd),
      accrualNet: money(net < 0n ? -net : net), accrualNetNegative: net < 0n, txs: flows.txs,
      method: '예치, 인출은 준비금 금고를 건드린 체인 거래(junior_deposit 금액, junior_withdraw 의 금고 감소분)에서 셉니다. 적립은 프로그램이 따로 세지 않아 장부(junior_cash)에서 예치를 빼고 인출을 더한 나머지로 계산합니다. 손실을 메운 몫이 있으면 그만큼 작게 나옵니다.',
    },
    writeDown: { juniorCashZero: c.juniorCash === 0n, navFull: money(nav), seniorNavZero: nav === 0n, rows },
    caps: { groupCapBps: c.groupCapBps, vesselCapBps: c.vesselCapBps, supplierCapBps: c.supplierCapBps, juniorMinBps: c.juniorMinBps, navFull: money(nav) },
    concentration: { top5: money(top5), top5Bps: nav > 0n ? Number((top5 * 10_000n) / nav) : 0, designBps: 3000, groups: outs.length },
  };
}

/** 값이 0인 지분 정리. 누구나 부른다(수수료는 부른 역할의 키가 낸다). 값이 0이 아니면 프로그램이 BadStatus 로 거절한다 */
export async function writeDown(ctx: Ctx, role: RoleId, body: WriteDownInput): Promise<TxResult> {
  let owner: PublicKey;
  const who = ctx.roleDefs().find((d) => d.id === body?.owner);
  try { owner = who ? ctx.pubkey(who.id) : new PublicKey(String(body?.owner)); } catch { return fail(400, 'BadInput', 'owner 는 역할 id 나 공개 키입니다.'); }
  if (body?.kind !== 'junior' && body?.kind !== 'senior') fail(400, 'BadInput', "kind 는 'junior' | 'senior' 입니다.");
  const ixs = [body.kind === 'junior' ? ix.writeDownWorthless({ juniorOwner: owner }) : ix.writeDownWorthless({ holderShare: ctx.chain.ata(owner, SHARE) })];
  const r = await run(ctx, {
    role, action: 'write_down_worthless', label: `값 0인 ${body.kind === 'junior' ? '후순위' : '선순위'} 지분 정리(${ctx.label(owner) ?? owner.toBase58().slice(0, 8)})`,
    ixs, signers: [ctx.signer(role)], subject: 'pool',
  });
  ctx.emit({ type: 'pool' });
  return r;
}

// ───────────── 실제 기록 한 줄 ─────────────
let realCache: RealRecord | null | undefined;
/** data/portmis/calls.csv 에서 시연선 V-01 의 첫 기항 한 줄을 읽어 체류 시간만 낸다. 날짜·선석·선명·대리점은 내보내지 않는다 */
export function realRecord(): RealRecord | null {
  if (realCache !== undefined) return realCache;
  realCache = null;
  const p = join(REPO_ROOT, 'data', 'portmis', 'calls.csv');
  if (!existsSync(p)) return null;
  const lines = readFileSync(p, 'utf8').split(/\r?\n/);
  const head = lines[0].split(',');
  const iv = head.indexOf('vessel'), ia = head.indexOf('arr'), id = head.indexOf('dep');
  const row = lines.slice(1).map((l) => l.split(',')).find((r) => r[iv] === 'HOJY');
  if (!row) return null;
  const t = (x: string) => Date.parse(x.replace(' ', 'T') + ':00Z');
  const h = (t(row[id]) - t(row[ia])) / 3_600_000;
  if (!Number.isFinite(h)) return null;
  realCache = {
    label: '시연선 V-01', dwellHours: Math.round(h * 10) / 10, source: '실제 기록(PORT-MIS 공개 자료 한 줄, data/portmis/calls.csv)',
    hidden: '날짜, 시각, 선석, 선명, 신고 대리점은 보이지 않습니다',
  };
  return realCache;
}
