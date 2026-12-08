// 거래를 만드는 일. 역할의 시험 키로 서명하고, 결과를 시간선에 남기고, 화면에 알린다.
// 규칙은 프로그램이 판단한다. 여기서는 거래를 만들 수 없는 경우(역할에 맞는 키나 계정이 없다)만 미리 막는다.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicKey, type Keypair, type TransactionInstruction } from '@solana/web3.js';
import { createMintToCheckedInstruction } from '@solana/spl-token';
import {
  SHARE, ST, TOKEN, bits, callPda, groupKey, isZero, ix, maskPermitNo, normalizePermitNo, permitKey as permitKeyOf, sha256, type Note,
} from '@hangjeok/lib';
import type { FileInput, MemberOp, NoteActionPath, NoteInput, PermitInput, PermitResult, PoolMoveInput, PoolMoveKind, TxResult } from '../../shared/types.ts';
import { hex, type Snapshot } from './chain.ts';
import { HttpError, fail, failProgram, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { normName } from './store.ts';
import { debtorGroup, money, navExit, noteView } from './views.ts';
import { verifyWithReview } from './review.ts';
import { recordScores, supplierIdHash } from './records.ts';

export const HEX64 = /^[0-9a-f]{64}$/i;
const usd = (x: unknown, what: string): bigint => {
  const n = Number(x);
  if (!Number.isFinite(n) || n < 0) fail(400, 'BadInput', `${what}이(가) 숫자가 아닙니다.`);
  return BigInt(Math.round(n * 1e6));
};

export type RunOpts = {
  role: RoleId; action: string; label: string; ixs: TransactionInstruction[]; signers: Keypair[];
  fp?: string | null; subject?: string | null; context?: string;
};

/** 거래 하나를 보내고 시간선에 남긴다 */
export async function run(ctx: Ctx, o: RunOpts): Promise<TxResult & { fp?: string }> {
  const r = await ctx.chain.send(o.ixs, o.signers, o.context);
  const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
  ctx.store.audit({
    ts, fp: o.fp ?? null, subject: o.subject ?? null, role: o.role, action: o.action, label: o.label, tx: r.tx ?? null, ok: r.ok ? 1 : 0,
    error: r.ok ? null : JSON.stringify({ ...r.error, logs: r.error.logs?.slice(-12) }),
  });
  ctx.emit({ type: o.fp ? 'note' : 'tx', fp: o.fp ?? undefined });
  if (!r.ok) return { ok: false, error: r.error };
  const out: TxResult & { fp?: string } = { ok: true, tx: r.tx };
  if (o.fp) {
    out.fp = o.fp;
    const s = await ctx.chain.snapshot(0);
    recordScores(ctx, s, o.label, r.tx ?? null); // 점수 이력(체인 밖, records.ts)
    const n = s.notes.get(o.fp);
    if (n) out.note = noteView(ctx, s, n, o.role) as TxResult extends { note?: infer N } ? N : never;
  }
  return out;
}

/** 체인 밖 일만 한 것(파일 저장 등)도 시간선에 남긴다 */
async function offchain(ctx: Ctx, role: RoleId, fp: string, action: string, label: string): Promise<TxResult & { fp?: string }> {
  const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
  ctx.store.audit({ ts, fp, subject: null, role, action, label, tx: null, ok: 1, error: null });
  ctx.emit({ type: 'note', fp });
  const s = await ctx.chain.snapshot(0);
  const n = s.notes.get(fp);
  return { ok: true, tx: '', fp, ...(n ? { note: noteView(ctx, s, n, role) } : {}) } as TxResult & { fp?: string };
}

const kindOf = (ctx: Ctx, role: RoleId) => ctx.role(role).kind;
function needKind(ctx: Ctx, role: RoleId, kinds: string[], what: string) {
  if (!kinds.includes(kindOf(ctx, role))) {
    const names: Record<string, string> = {
      supplier: '업체', attestor: '심사 담당', admin: '매입 금융회사(관리자)', operator: '운영자(자리 0)', investor: '투자자', junior: '후순위 투자자', public: '공개',
    };
    fail(403, 'RoleNotAllowed', `${what}은(는) ${kinds.map((k) => names[k] ?? k).join(', ')} 역할이 합니다.`, '화면 위에서 역할을 바꾸세요.');
  }
}

export async function loadNote(ctx: Ctx, fp: string): Promise<{ s: Snapshot; n: Note }> {
  if (!HEX64.test(fp)) fail(400, 'BadFingerprint', '채권 지문은 64자 16진수입니다.');
  const s = await ctx.chain.snapshot(0);
  const n = s.notes.get(fp.toLowerCase());
  if (!n) fail(404, 'NoteNotFound', '그런 채권이 체인에 없습니다.', '지문을 확인하세요.');
  return { s, n: n! };
}

// ───────────── 허가서 ─────────────
export async function createPermit(ctx: Ctx, role: RoleId, p: PermitInput): Promise<PermitResult> {
  needKind(ctx, role, ['supplier'], '허가서 올리기');
  if (!p || typeof p.permitNo !== 'string' || !normalizePermitNo(p.permitNo)) fail(400, 'BadInput', '적재허가서 신청번호를 넣으세요.');
  const v = ctx.store.vesselByAny(p.vesselId || p.vesselName || '');
  if (!v) fail(404, 'VesselNotFound', `모르는 배입니다: ${p.vesselId || p.vesselName}`, '공개 조회의 배 목록에 있는 이름(예: 합성선 S-01)을 쓰세요.');
  if (p.maskedImage && !p.maskConfirmed) {
    fail(400, 'MaskNotConfirmed', '사진의 주민등록번호, 주소 칸을 가렸는지 확인하지 않았습니다.', '가리기 도구로 가린 뒤 "가렸습니다"를 누르세요.');
  }
  const total = usd(p.totalUsd, '금액합계');
  if (total <= 0n) fail(400, 'ZeroAmount', '금액합계는 0보다 커야 합니다.');
  const supplier = ctx.pubkey(role);
  const pk = permitKeyOf(p.permitNo, v!.synthetic_id);
  const key = pk.toString('hex');
  const s = await ctx.chain.snapshot(0);
  const onChain = s.permits.get(key);
  const existing = ctx.store.permit(key);
  if (existing && existing.supplier !== supplier.toBase58()) failProgram(403, 'PermitMismatch');
  if (onChain && !onChain.supplier.equals(PublicKey.default) && !onChain.supplier.equals(supplier)) failProgram(403, 'PermitMismatch');
  let imageSha: string | null = existing?.image_sha ?? null;
  const now = s.now;
  if (p.maskedImage?.dataUrl) {
    const f = saveDataUrl(ctx, p.maskedImage.dataUrl, p.maskedImage.sha256);
    imageSha = f.sha;
    ctx.store.addFile({ fp: null, permit_key: key, kind: 'permit', name: `적재허가서(가림).${f.mime === 'image/jpeg' ? 'jpg' : f.mime === 'image/webp' ? 'webp' : 'png'}`, sha256: f.sha, masked: 1, mime: f.mime, path: f.path, ts: now });
  }
  const masked = maskPermitNo(p.permitNo);
  const fields = {
    permitNoMasked: masked, bizRegNo: p.bizRegNo, entryNo: p.entryNo, vesselName: v!.name, nationality: p.nationality,
    totalFace: money(total), master: p.master,
    ...(typeof p.callSign === 'string' && p.callSign.trim() ? { callSign: p.callSign.trim().toUpperCase().slice(0, 16) } : {}),
    ...(typeof p.permitDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.permitDate) ? { permitDate: p.permitDate } : {}),
    ...(p.loadingDone === 'yes' || p.loadingDone === 'no' ? { loadingDone: p.loadingDone } : {}),
  };
  ctx.store.upsertPermit({
    permit_key: key, permit_no: p.permitNo.trim(), permit_no_masked: masked, supplier: supplier.toBase58(), vessel_key: v!.key,
    total_micro: total.toString(), fields: JSON.stringify(fields), image_sha: imageSha, created_ts: existing?.created_ts ?? now,
  });
  ctx.store.audit({ ts: now, fp: null, subject: key, role, action: 'permit', label: `허가서 저장(신청번호 ${masked}, 금액합계 $${Number(total) / 1e6})`, tx: null, ok: 1, error: null });
  const lines = Math.max(onChain?.lines ?? 0, ...ctx.store.linesOf(key), 0);
  return {
    ok: true, permitKey: key, permitNoMasked: masked, vesselKey: v!.key,
    existingLines: onChain?.lines ?? 0, allocated: money(onChain?.allocated ?? 0n), totalFace: money(onChain && onChain.totalFace > 0n ? onChain.totalFace : total),
    nextLine: lines + 1,
  };
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/plain': 'txt' };
/** data URL 을 파일로 둔다. 주어진 sha256 과 다르면 거절한다 */
export function saveDataUrl(ctx: Ctx, dataUrl: string, expectSha?: string): { sha: string; mime: string; path: string; bytes: number } {
  const m = /^data:([\w/+.-]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) fail(400, 'BadInput', '파일은 data URL(data:...;base64,...)로 보내세요.');
  const mime = m![1] || 'application/octet-stream';
  const buf = m![2] ? Buffer.from(m![3], 'base64') : Buffer.from(decodeURIComponent(m![3]));
  if (buf.length === 0) fail(400, 'BadInput', '빈 파일입니다.');
  if (buf.length > 15 * 1024 * 1024) fail(400, 'BadInput', '파일이 너무 큽니다(15MB까지).');
  const sha = createHash('sha256').update(buf).digest('hex');
  if (expectSha && expectSha.toLowerCase() !== sha) fail(400, 'HashMismatch', '화면이 계산한 sha256 과 받은 파일의 sha256 이 다릅니다.', '파일을 다시 올리세요.');
  const name = `${sha}.${EXT[mime] ?? 'bin'}`;
  const path = join(ctx.store.filesDir, name);
  writeFileSync(path, buf);
  return { sha, mime, path, bytes: buf.length };
}

// ───────────── 채권 등록 ─────────────
export async function registerNote(ctx: Ctx, role: RoleId, input: NoteInput): Promise<TxResult & { fp?: string }> {
  needKind(ctx, role, ['supplier'], '송장 줄 등록');
  if (!input || !HEX64.test(input.permitKey ?? '')) fail(400, 'BadInput', 'permitKey(허가 지문)가 필요합니다. 먼저 허가서를 올리세요.');
  const permitKey = input.permitKey.toLowerCase();
  const prow = ctx.store.permit(permitKey);
  if (!prow) fail(404, 'PermitNotFound', '이 허가 지문의 허가서가 서버에 없습니다.', '먼저 허가서를 올리세요(POST /api/permits).');
  const supplier = ctx.signer(role);
  if (prow!.supplier !== supplier.publicKey.toBase58()) failProgram(403, 'PermitMismatch');
  const face = usd(input.faceUsd, '액면');
  const dueDays = Number(input.dueDays);
  if (!Number.isFinite(dueDays) || dueDays <= 0) fail(400, 'BadInput', '만기(일)를 넣으세요.');
  const recipient = (['buyer', 'owner', 'charterer'] as const).includes(input.recipient) ? input.recipient : 'buyer';

  const s = await ctx.chain.snapshot(0);
  const c = s.config;
  if (!c) fail(503, 'NotReady', '설정 계정이 아직 없습니다.');

  // 채무자(발주 회사): 지문이 오면 그대로, 이름이 오면 저장소에서 찾고 없으면 합성 지문을 만든다
  let debtorKey: string | null = null;
  let debtorName = (input.debtorName ?? '').trim();
  if (c!.debtorKeyByFinancier) {
    // G-013: 업체는 발주 회사 이름만 체인 밖으로 보낸다. 지문은 매입 금융회사가 자기 키로 만들어 넣는다(행동 'debtor-key').
    // 업체 경로는 매입 금융회사의 키를 읽지 않고, 업체에게 지문을 돌려주지 않는다
    if (input.debtorKey) failProgram(422, 'DebtorKeyBySupplier');
  } else if (input.debtorKey && HEX64.test(input.debtorKey)) {
    debtorKey = input.debtorKey.toLowerCase();
    debtorName ||= ctx.store.debtor(debtorKey)?.name ?? '';
  } else if (debtorName) {
    const d = ctx.store.debtorByName(debtorName);
    if (d) { debtorKey = d.key; debtorName = d.name; } else {
      const companyNo = `SYN-NAME|${normName(debtorName)}`;
      debtorKey = groupKey(companyNo).toString('hex');
      ctx.store.upsertDebtor({ key: debtorKey, name: debtorName, company_no: companyNo, synthetic: 1 });
    }
  }

  const vk = prow!.vessel_key;
  if (!s.vessels.has(vk)) failProgram(422, 'ScreeningStale', { message: '이 배의 계정이 아직 없습니다. 심사 담당이 배를 열고 제재 심사를 해야 합니다.' });
  const now = s.now;
  const delivery = input.deliveryTs ? Math.floor(Number(input.deliveryTs)) : now - 2;
  const confirmed = s.calls
    .filter((pc) => hex(pc.vkey) === vk && bits(pc.arrivalVotes).length >= c!.threshold && (pc.arrivalVotes & c!.portAttestorMask) !== 0)
    .sort((a, b) => Number(b.arrival - a.arrival));
  if (confirmed.length === 0) failProgram(422, 'PortCallUnattested');
  const fits = confirmed.find((pc) => {
    const departed = pc.departure > 0n && bits(pc.departureVotes).length >= c!.threshold && (pc.departureVotes & c!.portAttestorMask) !== 0;
    const end = departed ? Number(pc.departure) : Number(pc.arrival) + c!.maxStay;
    return Number(pc.arrival) <= delivery && delivery <= end;
  });
  const call = fits ?? confirmed.find((pc) => Number(pc.arrival) <= delivery) ?? confirmed[0];
  const arrival = Number(call.arrival);
  const used = ctx.store.linesOf(permitKey);
  const line = input.line !== undefined && input.line !== null && String(input.line) !== '' ? Math.floor(Number(input.line))
    : Math.max(s.permits.get(permitKey)?.lines ?? 0, ...used, 0) + 1;
  if (!Number.isInteger(line) || line < 0 || line > 65535) fail(400, 'BadInput', '줄 번호는 0~65535 사이 정수입니다.');
  const due = delivery + Math.round(dueDays * ctx.secondsPerDay);
  const docHash = sha256(Buffer.from(JSON.stringify({ permitKey, line, face: face.toString(), debtorKey, invoiceNo: input.invoiceNo ?? null, recipient })));
  const pkBuf = Buffer.from(permitKey, 'hex');
  const reg = ix.registerNote({
    supplier: supplier.publicKey, vesselKey: Buffer.from(vk, 'hex'), arrival, permitKey: pkBuf, line, permitTotal: BigInt(prow!.total_micro),
    face, deliveryTs: delivery, dueTs: due, docHash, ownerOrdered: recipient === 'owner', debtorKey: debtorKey ? Buffer.from(debtorKey, 'hex') : undefined,
  });
  const fp = createHash('sha256').update(Buffer.concat([pkBuf, Buffer.from([line & 0xff, line >> 8])])).digest('hex');
  const label = `송장 줄 등록: 줄 ${line}, 액면 $${(Number(face) / 1e6).toLocaleString('en-US')}, 만기 ${dueDays}일, ${debtorName || '발주 회사 없음'}`;
  const existed = Boolean(s.notes.get(fp));
  const r = await run(ctx, { role, action: 'register_note', label, ixs: [reg], signers: [supplier], fp: existed ? null : fp, subject: fp, context: 'register_note' });
  if (r.ok) {
    ctx.store.upsertNote({
      fp, permit_key: permitKey, line, supplier: supplier.publicKey.toBase58(), debtor_name: debtorName || null, debtor_key: debtorKey,
      // 송장번호를 비우면 지문 앞 8자로 만든다(은행 내역 대조가 같은 번호를 쓴다)
      recipient, invoice_no: input.invoiceNo?.trim() || `HJ-${fp.slice(0, 8).toUpperCase()}`, arrival, created_ts: now,
    });
    // 시간선은 저장 뒤에 다시 그린다(등록 줄이 채권 지문에 붙도록)
    const s2 = await ctx.chain.snapshot(0);
    const n = s2.notes.get(fp);
    if (n) r.note = noteView(ctx, s2, n, role);
  }
  return { ...r, fp };
}

// ───────────── 파일 ─────────────
export async function attachFile(ctx: Ctx, role: RoleId, fp: string, f: FileInput): Promise<TxResult & { fp?: string }> {
  const { n } = await loadNote(ctx, fp);
  fp = fp.toLowerCase();
  if (!f || !['po', 'invoice', 'receipt'].includes(f.kind)) fail(400, 'BadInput', "kind 는 'po' | 'invoice' | 'receipt' 중 하나입니다.");
  const me = ctx.pubkey(role);
  if (f.kind !== 'receipt' && !n.supplier.equals(me)) fail(403, 'RoleNotAllowed', '이 채권의 업체만 파일을 붙입니다.', '업체 역할로 바꾸세요.');
  let sha = (f.sha256 ?? '').toLowerCase();
  let path: string | null = null;
  let mime = 'application/octet-stream';
  if (f.dataUrl) {
    const saved = saveDataUrl(ctx, f.dataUrl, sha || undefined);
    sha = saved.sha; path = saved.path; mime = saved.mime;
  }
  if (!HEX64.test(sha)) fail(400, 'BadInput', 'sha256(64자 16진수)이나 dataUrl 이 필요합니다.');
  const ts = await ctx.chain.now();
  const names = { po: '발주서', invoice: '송장', receipt: '인수증' } as const;
  if (f.kind !== 'receipt') {
    ctx.store.addFile({ fp, permit_key: null, kind: f.kind, name: f.name || names[f.kind], sha256: sha, masked: f.masked ? 1 : 0, mime, path, ts });
    return offchain(ctx, role, fp, 'file', `${names[f.kind]} 파일 저장(sha256 ${sha.slice(0, 12)}…, 체인에는 올리지 않음)`);
  }
  const r = await run(ctx, {
    role, action: 'attach_receipt', label: `인수증 해시 첨부(sha256 ${sha.slice(0, 12)}…)`, fp,
    ixs: [ix.attachReceipt({ supplier: me, fp: Buffer.from(fp, 'hex'), receiptHash: Buffer.from(sha, 'hex') })], signers: [ctx.signer(role)],
  });
  if (r.ok) ctx.store.addFile({ fp, permit_key: null, kind: 'receipt', name: f.name || '인수증', sha256: sha, masked: f.masked ? 1 : 0, mime, path, ts });
  return r;
}

// ───────────── 채권 행동 ─────────────
export async function noteAction(ctx: Ctx, role: RoleId, fp: string, path: NoteActionPath, body: Record<string, unknown> = {}): Promise<TxResult & { fp?: string }> {
  const { s, n } = await loadNote(ctx, fp);
  fp = fp.toLowerCase();
  const c = s.config!;
  const kind = kindOf(ctx, role);
  const me = ctx.signer(role);
  const fpb = n.fingerprint;
  const vk = n.vesselKey;
  const v = s.vessels.get(hex(vk));
  const mint = ctx.usdMint();
  const supplierRole = ctx.roleOf(n.supplier);
  const closeArgs = (authority: PublicKey) => ({
    authority, supplier: n.supplier, vesselKey: vk, fp: fpb, mint, supplierToken: ctx.usdAta(n.supplier), group: n.groupKey,
  });
  const go = (action: string, label: string, ixs: TransactionInstruction[], signers: Keypair[], context?: string) =>
    run(ctx, { role, action, label, ixs, signers, fp, context });

  switch (path) {
    case 'verify':
      // 본문에 review(점검표·원본 허가번호·선박 번호)가 있으면 허가 지문을 다시 맞추고 점검표를 체인 밖에 남긴다(review.ts)
      return verifyWithReview(ctx, role, fp, n, body, go, [ix.verifyDocument({ attestor: me.publicKey, fp: fpb })], [me]);
    case 'attest-paid':
    if (body.paidOn !== undefined) {
      // G-008: 은행 입금일을 적는 입금 확인. 정상 여부를 서명 시각이 아니라 은행 입금일로 센다
      const paidOn = Math.floor(Number(body.paidOn));
      if (!Number.isFinite(paidOn)) fail(400, 'BadInput', 'paidOn(은행 입금일, 초)이 숫자가 아닙니다.');
      const ref = String(body.ref ?? `PAID|${fp}|${paidOn}`);
      return go('attest_paid_on', `입금 확인 서명(은행 입금일 ${new Date(paidOn * 1000).toISOString().slice(0, 10)})`,
        [ix.attestPaidOn({ attestor: me.publicKey, supplier: n.supplier, fp: fpb, group: n.groupKey, paidOn, remitRef: sha256(Buffer.from(ref)),
          vesselKey: n.prevStatus === ST.OVERDUE ? n.vesselKey : undefined })], [me]);
    } else {
      // 연체로 표시된 뒤 받은 건: 배 PDA 를 붙여 정족수가 모이면 배의 미결 연체를 푼다(첫 거래로는 세지 않는다)
      const wasOverdue = n.prevStatus === ST.OVERDUE;
      return go('attest_paid', wasOverdue ? '입금 확인 서명(배의 미결 연체 풀기)' : '입금 확인 서명(첫 거래)',
        [ix.attestPaid({ attestor: me.publicKey, supplier: n.supplier, fp: fpb, group: n.groupKey, vesselKey: wasOverdue ? n.vesselKey : undefined })], [me]);
    }
    case 'dispute': {
      const advanced = n.advance > 0n;
      return go('open_dispute', advanced ? '분쟁 서명(선지급 원금은 연체 원금으로 잡힘)' : '분쟁 서명',
        [ix.openDispute({ attestor: me.publicKey, vesselKey: vk, fp: fpb, group: advanced ? n.groupKey : null, impair: advanced })], [me]);
    }
    case 'overdue': {
      const group = n.advance > 0n ? n.groupKey : null;
      const label = n.status === ST.DISPUTED ? '분쟁 중 선지급 원금을 연체 원금에 넣기' : '연체 표시';
      return go('mark_overdue', label, [ix.markOverdue({ caller: me.publicKey, vesselKey: vk, fp: fpb, group })], [me]);
    }
    case 'advance': {
      needKind(ctx, role, ['admin', 'supplier'], '선지급 실행');
      if (kind === 'supplier' && !n.supplier.equals(me.publicKey)) failProgram(403, 'Unauthorized', { message: '다른 업체의 채권입니다.' });
      if (!supplierRole) fail(409, 'NoSupplierKey', '이 채권 업체의 시험 키가 서버에 없습니다.');
      const sk = ctx.signer(supplierRole!.id);
      const group = debtorGroup(n, v);
      const label = kind === 'admin' ? '선지급 실행(매입 금융회사 요청, 프로그램이 요구하는 업체 서명은 서버의 업체 시험 키로)' : '선지급 실행';
      return go('advance', label, [ix.advance({ supplier: sk.publicKey, vesselKey: vk, fp: fpb, group, mint, supplierToken: ctx.usdAta(sk.publicKey) })], [sk]);
    }
    case 'payment': {
      const amount = body.amountUsd !== undefined ? usd(body.amountUsd, '금액') : n.face;
      return go('record_payment', `수금 신고 $${Number(amount) / 1e6}`,
        [ix.recordPayment({ supplier: me.publicKey, vesselKey: vk, fp: fpb, amount, group: debtorGroup(n, v) })], [me]);
    }
    case 'countersign': {
      needKind(ctx, role, ['admin', 'operator', 'attestor'], '선장 서명 받기');
      const call = s.calls.find((pc) => callPda(pc.vkey, pc.arrival).equals(n.portCall));
      if (!call) failProgram(422, 'PortCallUnattested');
      const name = `master-${hex(vk).slice(0, 16)}-${call!.arrival}`;
      const master = ctx.keys.get(name);
      const ixs: TransactionInstruction[] = [];
      const signers: Keypair[] = [ctx.keys.att0];
      const enrolled = call!.masterKey.equals(master.publicKey) && bits(call!.masterVotes).length >= c.threshold;
      if (!enrolled) {
        ixs.push(ix.enrollMasterKey({ attestor: ctx.keys.att0.publicKey, vesselKey: vk, arrival: call!.arrival, master: master.publicKey }));
        ixs.push(ix.enrollMasterKey({ attestor: ctx.keys.att1.publicKey, vesselKey: vk, arrival: call!.arrival, master: master.publicKey }));
        signers.push(ctx.keys.att1);
      }
      ixs.push(ix.countersignNote({ master: master.publicKey, vesselKey: vk, arrival: call!.arrival, fp: fpb }));
      signers.push(master);
      return go('countersign_note', '선장 서명(시연: 운영자, 심사 담당 1이 합성 선장 키를 올리고 그 키로 서명. 관문 2에서는 비율을 올리지 않음)', ixs, signers);
    }
    case 'resolve': {
      if (typeof body.upheld !== 'boolean') fail(400, 'BadInput', 'upheld(인용이면 true, 기각이면 false)가 필요합니다.');
      const upheld = body.upheld as boolean;
      return go('resolve_dispute', upheld ? '분쟁 인용(채권 취소)' : '분쟁 기각',
        [ix.resolveDispute({ ...closeArgs(me.publicKey), permitKey: upheld ? n.permitKey : null, upheld })], [me]);
    }
    case 'cancel':
      return go('cancel_unadvanced', '선지급 전 취소',
        [ix.cancelUnadvanced({ authority: me.publicKey, supplier: n.supplier, vesselKey: vk, fp: fpb, permitKey: n.permitKey })], [me]);
    case 'dismiss':
      return go('dismiss_unadvanced_dispute', '분쟁 기각(선지급 전)',
        [ix.dismissUnadvancedDispute({ authority: me.publicKey, supplier: n.supplier, vesselKey: vk, fp: fpb, permitKey: n.permitKey })], [me]);
    case 'debtor-key': {
      // G-013: 매입 금융회사(심사 자리 1·2)가 자기 키로 발주 회사 지문을 만들어 넣는다. 업체 경로는 이 키를 읽지 않는다
      const seat = ctx.role(role).attestorIndex;
      if (kind !== 'attestor' || (seat !== 1 && seat !== 2)) fail(403, 'RoleNotAllowed', '발주 회사 지문은 매입 금융회사의 심사 담당(자리 1, 2)이 넣습니다.', '심사 담당 1, 2 역할로 바꾸세요.');
      if (!c.debtorKeyByFinancier) failProgram(409, 'FeatureOff');
      const row = ctx.store.note(fp);
      const name = String(body.debtorName ?? row?.debtor_name ?? '').trim();
      if (!name && !body.companyNo) fail(400, 'BadInput', '발주 회사 이름(debtorName)이나 사업자번호(companyNo)가 필요합니다.');
      const companyNo = String(body.companyNo ?? ctx.store.debtorByName(name)?.company_no ?? `SYN-NAME|${normName(name)}`);
      const key = groupKey(companyNo, ctx.keys.financierHmacKey());
      const r = await go('set_debtor_key', `발주 회사 지문 넣기(매입 금융회사 키): ${name || '사업자번호로'}`,
        [ix.setDebtorKey({ attestor: me.publicKey, fp: fpb, debtorKey: key })], [me]);
      if (r.ok && row) ctx.store.upsertNote({ ...row, debtor_name: name || row.debtor_name, debtor_key: key.toString('hex') });
      return r;
    }
    case 'consent-short': {
      // G-018: 업체(채권 주인)가 "받은 돈이 이 금액 이상이면 감액 종결해도 된다"에 서명한다
      needKind(ctx, role, ['supplier'], '감액 종결 동의');
      if (!n.supplier.equals(me.publicKey)) failProgram(403, 'Unauthorized', { message: '다른 업체의 채권입니다.' });
      const min = usd(body.minRepaidUsd, '최소 회수액');
      return go('consent_settle_short', `감액 종결에 동의(받은 돈이 $${Number(min) / 1e6} 이상일 때)`,
        [ix.consentSettleShort({ supplier: me.publicKey, fp: fpb, minRepaid: min })], [me]);
    }
    // ── 7회차 P2 심사 칸(추가 설정이 꺼져 있으면 프로그램이 FeatureOff 로 거절한다) ──
    case 'question-doc': {
      // G-003: 업체가 질문별 서류 해시를 붙인다. q 4 선적완료증명서, 5 발주서, 7 구매 약관, 0 양도 통지서
      needKind(ctx, role, ['supplier'], '질문별 서류 붙이기');
      if (!n.supplier.equals(me.publicKey)) failProgram(403, 'Unauthorized', { message: '다른 업체의 채권입니다.' });
      const q = Number(body.q);
      const sha = String(body.sha256 ?? '').toLowerCase();
      if (![0, 4, 5, 7].includes(q) || !HEX64.test(sha)) fail(400, 'BadInput', 'q(0, 4, 5, 7)와 sha256(64자 16진수)이 필요합니다.');
      const names: Record<number, string> = { 0: '양도 통지서', 4: '④ 선적완료증명서 사본', 5: '⑤ 발주서', 7: '⑦ 구매 약관' };
      return go('attach_question_doc', `${names[q]} 해시 첨부(sha256 ${sha.slice(0, 12)}…)`,
        [ix.attachQuestionDoc({ supplier: me.publicKey, fp: fpb, q, hash: Buffer.from(sha, 'hex') })], [me]);
    }
    case 'attest-question': {
      // G-003: 심사 담당의 질문별 대조 서명. 서명은 사람이 사본을 봤다는 기록이지 세관·발주자의 확인이 아니다
      needKind(ctx, role, ['attestor', 'operator'], '질문별 대조 서명');
      const q = Number(body.q);
      if (![2, 3, 4, 5, 7].includes(q)) fail(400, 'BadInput', 'q(2, 3, 4, 5, 7)가 필요합니다.');
      const labels: Record<number, string> = { 2: '② 허가 사본 대조, 세관 확인 아님', 3: '③ 인수 확인 대조', 4: '④ 적재 완료: 선적완료증명서 사본 대조, 세관 확인 아님', 5: '⑤ 발주서 대조', 7: '⑦ 양도 가능성: 구매 약관 확인, 외부 양도는 모름' };
      return go('attest_question', labels[q], [ix.attestQuestion({ attestor: me.publicKey, fp: fpb, q })], [me]);
    }
    case 'approve': {
      // G-004: 매입 승인(두 사람). 금융회사 내부 결재는 따로다
      needKind(ctx, role, ['attestor', 'operator'], '매입 승인');
      const days = Number(body.validDays ?? 1);
      if (!(days > 0)) fail(400, 'BadInput', 'validDays(유효 일수)가 0보다 커야 합니다.');
      const validSecs = Math.round(days * ctx.secondsPerDay);
      return go('approve_purchase', `매입 승인(유효 ${days}일, 두 사람. 금융회사 내부 결재는 따로)`,
        [ix.approvePurchase({ attestor: me.publicKey, fp: fpb, validSecs })], [me]);
    }
    case 'revoke-approval':
      // G-005: 관리자나 심사 담당 하나. 줄은 남는다
      needKind(ctx, role, ['admin', 'attestor', 'operator'], '매입 승인 거두기');
      return go('revoke_purchase_approval', '매입 승인 거두기(줄은 남습니다)', [ix.revokePurchaseApproval({ authority: me.publicKey, fp: fpb })], [me]);
    case 'no-finance':
      // G-009: 업체(채권 주인)나 관리자. 되돌리지 않는다
      needKind(ctx, role, ['supplier', 'admin'], '금융 미사용 표시');
      if (kind === 'supplier' && !n.supplier.equals(me.publicKey)) failProgram(403, 'Unauthorized', { message: '다른 업체의 채권입니다.' });
      return go('mark_no_finance', '이 줄은 금융을 쓰지 않습니다(첫 거래 기록용)', [ix.markNoFinance({ authority: me.publicKey, fp: fpb })], [me]);
    case 'hold': {
      // G-007: 관리자. 1 입금 미배분, 2 보완 대기
      needKind(ctx, role, ['admin'], '보류');
      const k = Number(body.kind);
      if (k !== 1 && k !== 2) fail(400, 'BadInput', 'kind(1 입금 미배분, 2 보완 대기)가 필요합니다.');
      return go('set_hold', k === 1 ? '입금 미배분(송금 참조로 나눌 때까지)' : '보완 대기(정상 접수일이 없으면 지연을 세지 않습니다)',
        [ix.setHold({ admin: me.publicKey, fp: fpb, kind: k })], [me]);
    }
    case 'clear-hold': {
      needKind(ctx, role, ['admin'], '보류 풀기');
      const due = body.newDueTs === undefined || body.newDueTs === null ? null : Math.floor(Number(body.newDueTs));
      if (due !== null && !Number.isFinite(due)) fail(400, 'BadInput', 'newDueTs(새 만기, 초)가 숫자가 아닙니다.');
      return go('clear_hold', due === null ? '보류 풀기' : `보류 풀기(새 만기 ${new Date(due * 1000).toISOString().slice(0, 10)})`,
        [ix.clearHold({ admin: me.publicKey, fp: fpb, newDueTs: due })], [me]);
    }
    case 'settle-short':
      return go('settle_short', '감액 종결', [ix.settleShort(closeArgs(me.publicKey))], [me]);
    case 'write-off':
      return go('write_off', '상각', [ix.writeOff(closeArgs(me.publicKey))], [me]);
    case 'repay': {
      const amount = usd(body.amountUsd ?? Number(n.face - n.repaid) / 1e6, '금액');
      const paidOn = body.paidOn !== undefined ? Math.floor(Number(body.paidOn)) : s.now;
      const charge = body.bankChargeUsd !== undefined ? usd(body.bankChargeUsd, '은행 수수료') : 0n;
      const ref = String(body.ref ?? `MANUAL|${fp}|${s.now}`);
      return repay(ctx, role, n, { amount, paidOn, remitRef: sha256(Buffer.from(ref)), bankCharge: charge, label: `상환 반영(수동) $${Number(amount) / 1e6}` });
    }
    // 7회차 P3(추가 설정에서만): 업체 되사기 대금(G-043·G-010), 업체 부채로 옮기기(G-017), 상각 뒤 회수(G-042)
    case 'buyback': {
      needKind(ctx, role, ['admin'], '되사기 대금 받기');
      if (!supplierRole) fail(409, 'NoSupplierKey', '이 채권 업체의 시험 키가 서버에 없습니다.');
      const sk = ctx.signer(supplierRole!.id);
      const amount = usd(body.amountUsd ?? Number(n.lossSenior + n.lossJunior - n.recSenior - n.recJunior) / 1e6, '금액');
      const ref = String(body.ref ?? `BUYBACK|${fp}|${s.now}`);
      return go('receive_buyback', `되사기 대금 $${Number(amount) / 1e6}(후순위 → 선순위 손실을 채움. 업체 서명은 서버의 업체 시험 키로)`,
        [ix.receiveBuyback({ supplier: sk.publicKey, admin: me.publicKey, fp: fpb, mint, supplierToken: ctx.usdAta(sk.publicKey), amount, refHash: sha256(Buffer.from(ref)) })], [sk, me]);
    }
    case 'book-debt':
      needKind(ctx, role, ['admin'], '업체 부채로 옮기기');
      return go('book_supplier_debt', '손실을 업체 부채로 옮기기(다음 선지급에서 뗌)', [ix.bookSupplierDebt({ admin: me.publicKey, supplier: n.supplier, fp: fpb })], [me]);
    case 'recover': {
      needKind(ctx, role, ['admin'], '상각 뒤 회수');
      // 프로그램도 BadStatus 로 거절한다. 선지급하지 않은 채권은 채무자 그룹 계정이 없어 계정 오류가 먼저 나므로 서버에서 먼저 거른다
      if (n.status !== ST.DEFAULTED) failProgram(422, 'BadStatus', { message: '상각한 채권에만 회수를 넣습니다.' });
      const amount = usd(body.amountUsd ?? Number(n.face - n.repaid - n.debtorRecovered) / 1e6, '금액');
      const paidOn = body.paidOn !== undefined ? Math.floor(Number(body.paidOn)) : s.now;
      if (!Number.isFinite(paidOn)) fail(400, 'BadInput', 'paidOn(은행 입금일, 초)이 숫자가 아닙니다.');
      const ref = String(body.ref ?? `RECOVER|${fp}|${paidOn}`);
      const payerToken = ctx.usdAta(me.publicKey);
      // 은행 입금은 repay 와 같이 시험 민트 발행으로 흉내 낸다
      const ixs: TransactionInstruction[] = amount > 0n ? [createMintToCheckedInstruction(mint, payerToken, ctx.keys.admin.publicKey, amount, 6, [], TOKEN)] : [];
      ixs.push(ix.recoverWrittenOff({ payer: me.publicKey, supplier: n.supplier, fp: fpb, group: n.groupKey, mint, payerToken, supplierToken: ctx.usdAta(n.supplier),
        amount, paidOn, remitRef: sha256(Buffer.from(ref)) }));
      return go('recover_written_off', `상각 뒤 회수 $${Number(amount) / 1e6}(선순위 → 후순위 → 유보금 차례로 채움)`, ixs, [me]);
    }
    default:
      return fail(404, 'NoSuchAction', `모르는 행동입니다: ${path}`);
  }
}

/** 상환. 매입 금융회사(관리자 키)의 수금 계좌에 은행 입금액을 넣고(시연: 민트로 발행) 같은 거래에서 repay_note 를 부른다 */
export async function repay(ctx: Ctx, role: RoleId, n: Note, a: { amount: bigint; paidOn: number; remitRef: Buffer; bankCharge: bigint; label: string; row?: number | null }) {
  const me = ctx.signer(role);
  const mint = ctx.usdMint();
  const ixs: TransactionInstruction[] = [];
  const payerToken = ctx.usdAta(me.publicKey);
  const signers = [me];
  if (kindOf(ctx, role) === 'admin' && a.amount > 0n) {
    // 은행 입금이 관리자 키의 수금 계좌에 들어온 것을 시연에서는 달러 토큰 발행으로 흉내 낸다(관리자 키가 민트 권한을 가진 시험 민트)
    ixs.push(createMintToCheckedInstruction(mint, payerToken, ctx.keys.admin.publicKey, a.amount, 6, [], TOKEN));
  }
  ixs.push(ix.repayNote({
    payer: me.publicKey, supplier: n.supplier, vesselKey: n.vesselKey, fp: n.fingerprint, group: n.groupKey, mint, payerToken,
    supplierToken: ctx.usdAta(n.supplier), amount: a.amount, paidOn: a.paidOn, remitRef: a.remitRef, bankCharge: a.bankCharge,
  }));
  return run(ctx, { role, action: 'repay_note', label: a.label, ixs, signers, fp: hex(n.fingerprint) });
}

// ───────────── 배 ─────────────
/**
 * 입항·출항·제재 서명은 검증 자리의 키로 한다. 자리 0은 운영자(att0), 자리 1·2는 심사 담당.
 * 관리자 키(매입 금융회사)는 검증 자리가 아니다. 예전처럼 관리자가 자리 0 키를 대신 쓰지 않는다(기획 3.5절)
 */
const attestorKey = (ctx: Ctx, role: RoleId): Keypair => {
  needKind(ctx, role, ['operator', 'attestor'], '입항, 제재 서명');
  return ctx.signer(role);
};

export async function attestScreening(ctx: Ctx, role: RoleId, key: string, body: { sanctionListed?: boolean; flagTier?: number; groupKey?: string | null }) {
  if (!HEX64.test(key)) fail(400, 'BadInput', '배 지문은 64자 16진수입니다.');
  key = key.toLowerCase();
  const s = await ctx.chain.snapshot(0);
  const c = s.config;
  if (!c) fail(503, 'NotReady', '설정 계정이 아직 없습니다.');
  const row = ctx.store.vessel(key);
  const v = s.vessels.get(key);
  const signer = attestorKey(ctx, role);
  const listed = Boolean(body?.sanctionListed);
  const vkb = Buffer.from(key, 'hex');
  let vals: { listHash: Buffer; asOf: number; flagTier: number; group: Buffer } | null = null;
  // 다른 자리가 먼저 서명한 같은 결과가 있으면 같은 값(명단 해시·기준 시각·선적국 등급·그룹)에 서명해야 표가 합쳐진다
  if (v && v.pendingVotes && v.pendingListed === listed) {
    vals = { listHash: v.pendingListHash, asOf: Number(v.pendingAsOf), flagTier: v.pendingFlagTier, group: v.pendingGroupKey };
  } else if (v && v.screenVotes && bits(v.screenVotes).length < c!.threshold && v.sanctionListed === listed) {
    vals = { listHash: v.listHash, asOf: Number(v.screenedAsOf), flagTier: v.flagTier, group: v.groupKey };
  }
  if (!vals) {
    const flagTier = body?.flagTier !== undefined ? Number(body.flagTier) : row?.flag_tier ?? v?.flagTier ?? 0;
    const g = body?.groupKey !== undefined ? body.groupKey : row?.group_key ?? (v && !isZero(v.groupKey) ? hex(v.groupKey) : null);
    const asOf = s.now - 1;
    vals = {
      listHash: sha256(Buffer.from(`합성 제재 명단(시연) ${new Date(asOf * 1000).toISOString().slice(0, 10)}`)), asOf, flagTier,
      group: g && HEX64.test(g) ? Buffer.from(g, 'hex') : Buffer.alloc(32),
    };
  }
  const ixs: TransactionInstruction[] = [];
  if (!v) ixs.push(ix.openVessel({ attestor: signer.publicKey, vesselKey: vkb }));
  ixs.push(ix.attestScreening({ attestor: signer.publicKey, vesselKey: vkb, listed, listHash: vals.listHash, asOf: vals.asOf, flagTier: vals.flagTier, groupKey: vals.group }));
  const r = await run(ctx, { role, action: 'attest_screening', label: `제재 심사 서명(${listed ? '명단에 있음' : '명단에 없음'}, 선적국 등급 ${vals.flagTier})`, ixs, signers: [signer], subject: key });
  ctx.emit({ type: 'vessel', key });
  return r;
}

export async function attestPortCall(ctx: Ctx, role: RoleId, key: string, body: { arrival?: number }) {
  if (!HEX64.test(key)) fail(400, 'BadInput', '배 지문은 64자 16진수입니다.');
  key = key.toLowerCase();
  const arrival = Math.floor(Number(body?.arrival));
  if (!Number.isFinite(arrival) || arrival <= 0) fail(400, 'BadInput', 'arrival(입항 시각, unix 초)이 필요합니다.');
  const s = await ctx.chain.snapshot(0);
  const signer = attestorKey(ctx, role);
  const vkb = Buffer.from(key, 'hex');
  const ixs: TransactionInstruction[] = [];
  if (!s.vessels.has(key)) ixs.push(ix.openVessel({ attestor: signer.publicKey, vesselKey: vkb }));
  ixs.push(ix.attestPortCall({ attestor: signer.publicKey, vesselKey: vkb, arrival }));
  const seat = ctx.role(role).attestorIndex;
  const r = await run(ctx, { role, action: 'attest_port_call', label: `입항 확인 서명(자리 ${seat ?? '?'}, 입항 ${new Date(arrival * 1000).toISOString().slice(0, 16)}Z)`, ixs, signers: [signer], subject: key });
  ctx.emit({ type: 'vessel', key });
  return r;
}

// ───────────── 풀 ─────────────
export async function poolMove(ctx: Ctx, role: RoleId, kind: PoolMoveKind, body: PoolMoveInput) {
  const s = await ctx.chain.snapshot(0);
  const c = s.config;
  if (!c) fail(503, 'NotReady', '설정 계정이 아직 없습니다.');
  const me = ctx.signer(role);
  const mint = ctx.usdMint();
  const token = ctx.usdAta(me.publicKey);
  const label = (x: string) => x;
  let ixs: TransactionInstruction[];
  let text: string;
  if (kind === 'deposit' || kind === 'withdraw') {
    needKind(ctx, role, ['investor'], '선순위 예치, 환매');
    const share = ctx.chain.ata(me.publicKey, SHARE);
    if (kind === 'deposit') {
      const amount = usd(body?.amountUsd, '예치 금액');
      ixs = [ix.deposit({ investor: me.publicKey, mint, investorToken: token, investorShare: share, amount })];
      text = `선순위 예치 $${Number(amount) / 1e6}`;
    } else {
      let shares: bigint;
      if (body?.shares) shares = BigInt(body.shares);
      else {
        const amount = usd(body?.amountUsd, '환매 금액');
        const nav = navExit(c!);
        shares = nav > 0n ? (amount * s.vaults.shareSupply + nav - 1n) / nav : 0n;
      }
      ixs = [ix.withdraw({ investor: me.publicKey, mint, investorToken: token, investorShare: share, shares })];
      text = `선순위 환매 지분 ${shares}`;
    }
  } else {
    needKind(ctx, role, ['junior', 'investor'], '후순위 예치, 인출');
    if (kind === 'junior-deposit') {
      const amount = usd(body?.amountUsd, '예치 금액');
      ixs = [ix.juniorDeposit({ provider: me.publicKey, mint, providerToken: token, amount })];
      text = `후순위 예치 $${Number(amount) / 1e6}`;
    } else {
      let shares: bigint;
      if (body?.shares) shares = BigInt(body.shares);
      else {
        const amount = usd(body?.amountUsd, '인출 금액');
        const priced = c!.juniorCash > c!.impairedPrincipal ? c!.juniorCash - c!.impairedPrincipal : 0n;
        shares = priced > 0n ? (amount * c!.juniorSharesTotal) / priced : 0n;
      }
      ixs = [ix.juniorWithdraw({ provider: me.publicKey, mint, providerToken: token, shares })];
      text = `후순위 인출 지분 ${shares}`;
    }
  }
  const r = await run(ctx, { role, action: kind.replace('-', '_'), label: label(text), ixs, signers: [me], subject: 'pool' });
  ctx.emit({ type: 'pool' });
  return r;
}

export async function releaseReserve(ctx: Ctx, role: RoleId, pubkey: string) {
  let target: PublicKey;
  try { target = new PublicKey(pubkey); } catch { return fail(400, 'BadInput', '업체 공개 키가 이상합니다.'); }
  const r0 = ctx.roleOf(target);
  if (!r0 || r0.kind !== 'supplier') fail(404, 'SupplierNotFound', '서버가 키를 가진 업체가 아닙니다.');
  const kind = kindOf(ctx, role);
  if (kind === 'supplier' && !ctx.pubkey(role).equals(target)) fail(403, 'RoleNotAllowed', '자기 유보금만 돌려받습니다.');
  if (kind !== 'supplier' && kind !== 'admin') fail(403, 'RoleNotAllowed', '유보금 돌려주기는 매입 금융회사(관리자)나 그 업체가 합니다.');
  const sk = ctx.signer(r0!.id);
  return run(ctx, {
    role, action: 'release_supplier_reserve', label: `유보금 돌려주기(${r0!.label})${kind === 'admin' ? ' — 프로그램이 요구하는 업체 서명은 서버의 업체 시험 키로' : ''}`,
    ixs: [ix.releaseSupplierReserve({ supplier: sk.publicKey, mint: ctx.usdMint(), supplierToken: ctx.usdAta(sk.publicKey) })], signers: [sk], subject: target.toBase58(),
  });
}

// ───────────── 회원·멈춤 ─────────────
export async function members(ctx: Ctx, role: RoleId, op: MemberOp) {
  if (!op || !op.roleId) fail(400, 'BadInput', 'roleId 가 필요합니다.');
  const t = ctx.role(op.roleId);
  const me = ctx.signer(role);
  const wallet = ctx.pubkey(t.id);
  switch (op.op) {
    case 'register':
      if (!t.memberRole) fail(400, 'BadInput', '업체, 투자자, 후순위 역할만 회원으로 등록합니다.');
      return run(ctx, { role, action: 'register_member', label: `회원 등록: ${t.label}`, ixs: [ix.registerMember({ admin: me.publicKey, wallet, role: t.memberRole!, ...(supplierIdHash(t.id) ? { idHash: supplierIdHash(t.id)! } : {}) })], signers: [me], subject: wallet.toBase58() });
    case 'setActive': {
      const share = t.kind === 'investor' && !op.active ? ctx.chain.ata(wallet, SHARE) : undefined;
      return run(ctx, { role, action: 'set_member_active', label: `회원 ${op.active ? '켜기' : '끄기'}: ${t.label}`, ixs: [ix.setMemberActive({ admin: me.publicKey, wallet, active: Boolean(op.active), investorShare: share })], signers: [me], subject: wallet.toBase58() });
    }
    case 'setInvestorApproved':
      return run(ctx, {
        role, action: 'set_investor_approved', label: `투자자 ${op.approved ? '승인(지분 계좌 동결 해제)' : '승인 취소(동결)'}: ${t.label}`,
        ixs: [ix.setInvestorApproved({ admin: me.publicKey, owner: wallet, investorShare: ctx.chain.ata(wallet, SHARE), approved: Boolean(op.approved) })], signers: [me], subject: wallet.toBase58(),
      });
    default:
      return fail(400, 'BadInput', "op 는 'register' | 'setActive' | 'setInvestorApproved' 중 하나입니다.");
  }
}

/** 수수료 금고 인출(G-040, 추가 설정 feeRecipient 에서만). 받는 계좌는 설정에 적힌 수령인의 달러 계좌 */
export async function withdrawFees(ctx: Ctx, role: RoleId, body: { amountUsd?: unknown } = {}) {
  needKind(ctx, role, ['admin'], '수수료 금고 인출');
  const me = ctx.signer(role);
  const s = await ctx.chain.snapshot(0);
  const c = s.config;
  if (!c || !c.extSet || c.feeRecipient.equals(PublicKey.default)) fail(409, 'FeatureOff', '추가 설정에 수수료 수령인이 없습니다.');
  const amount = usd(body.amountUsd, '금액');
  const r = await run(ctx, {
    role, action: 'withdraw_fees', label: `수수료 금고 인출 $${Number(amount) / 1e6}`,
    ixs: [ix.withdrawFees({ admin: me.publicKey, mint: ctx.usdMint(), recipientToken: ctx.usdAta(c!.feeRecipient), amount })], signers: [me], subject: 'pool',
  });
  ctx.emit({ type: 'pool' });
  return r;
}

export async function pause(ctx: Ctx, role: RoleId, paused: boolean) {
  const me = ctx.signer(role);
  const r = await run(ctx, { role, action: 'set_paused', label: paused ? '일시정지' : '일시정지 풀기', ixs: [ix.setPaused({ admin: me.publicKey, paused: Boolean(paused) })], signers: [me], subject: 'config' });
  ctx.emit({ type: 'pool' });
  return r;
}

export { HttpError };
export const permitNumberKey = (permitNo: string, vesselId: string) => permitKeyOf(permitNo, vesselId).toString('hex');
export const normalizedPermitNo = normalizePermitNo;
