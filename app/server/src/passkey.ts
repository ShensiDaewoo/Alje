// 선장 패스키 인수 확인(G-033, 앱·서버 쪽). 체인 밖 검증이다: 서버가 WebAuthn 확인 응답을 @simplewebauthn/server 로 검증하고
// 패스키 공개 키 해시·확인 응답 해시·영수 내용 해시를 저장소에 남긴다. 프로그램은 아직 이것을 검증하지 않는다
// (프로그램 쪽 명세: docs/passkey-onchain-spec.md). 같은 확인 응답으로 만든 secp256r1 사전 컴파일 명령을 함께 남겨 둔다.
//
// 흐름(인수 확인 화면 #/receipt/:fp)
//   GET  /api/passkey/:fp                       기항·등록된 패스키·남긴 인수 확인
//   POST /api/passkey/:fp/enroll/options        패스키 등록 선택지(P-256, ES256 만)
//   POST /api/passkey/:fp/enroll                등록 응답 검증 → 기항(port call)에 묶어 저장(체인 밖, 정족수 승인 없음)
//   POST /api/passkey/:fp/receipt/options       영수 내용을 만들고 도전값 = sha256(영수 내용 해시 ‖ 기항 주소 ‖ 채권 지문)
//   POST /api/passkey/:fp/receipt               확인 응답 검증 → 기록(도전값은 한 번만 쓴다. 같은 확인 응답은 두 번 받지 않는다)
//
// 시연: 실제 선장·실제 휴대전화로 시험하지 않았다. 시험은 브라우저 가상 인증기(Playwright CDP)와 시험 안의 소프트웨어 인증기로만 했다.
import { createHash, createPublicKey, randomBytes, verify as verifySig } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { cose, decodeCredentialPublicKey, isoBase64URL } from '@simplewebauthn/server/helpers';
import { ST, bits, callPda, secp256r1 } from '@hangjeok/lib';
import { hex } from './chain.ts';
import { HttpError, fail, failProgram, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { loadNote } from './ops.ts';

const { compressP256, receiptChallenge, secp256r1FromAssertion, parseSecp256r1InstructionData, base64url, SECP256R1_PROGRAM_ID } = secp256r1;

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();
const CHALLENGE_MS = 5 * 60_000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS passkeys (
  credential_id TEXT PRIMARY KEY, port_call TEXT NOT NULL, cose TEXT NOT NULL, p256 TEXT NOT NULL, pubkey_hash TEXT NOT NULL,
  counter INTEGER NOT NULL, rp_id TEXT NOT NULL, label TEXT NOT NULL, created_ts INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS passkey_challenges (
  challenge TEXT PRIMARY KEY, kind TEXT NOT NULL, fp TEXT NOT NULL, port_call TEXT NOT NULL, receipt_hash TEXT, receipt_json TEXT,
  rp_id TEXT NOT NULL, origin TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS passkey_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, fp TEXT NOT NULL, port_call TEXT NOT NULL, credential_id TEXT NOT NULL, pubkey_hash TEXT NOT NULL,
  receipt_hash TEXT NOT NULL, assertion_hash TEXT NOT NULL UNIQUE, challenge TEXT NOT NULL, receipt_json TEXT NOT NULL,
  precompile_data TEXT NOT NULL, counter INTEGER NOT NULL, user_verified INTEGER NOT NULL, ts INTEGER NOT NULL
);
`;

type PasskeyRow = { credential_id: string; port_call: string; cose: string; p256: string; pubkey_hash: string; counter: number; rp_id: string; label: string; created_ts: number; active: number };
type ChallengeRow = { challenge: string; kind: string; fp: string; port_call: string; receipt_hash: string | null; receipt_json: string | null; rp_id: string; origin: string; expires: number; used: number };
type ReceiptRow = { id: number; fp: string; port_call: string; credential_id: string; pubkey_hash: string; receipt_hash: string; assertion_hash: string; challenge: string; receipt_json: string; precompile_data: string; counter: number; user_verified: number; ts: number };

const ready = new WeakSet<object>();
function db(ctx: Ctx) {
  const st = ctx.store;
  if (!ready.has(st)) {
    st.db.exec(SCHEMA);
    st.wipeHooks.push(() => st.db.exec('DELETE FROM passkeys; DELETE FROM passkey_challenges; DELETE FROM passkey_receipts;'));
    ready.add(st);
  }
  return st.db;
}

/** 요청의 Origin 에서 RP ID(호스트 이름)와 origin 을 정한다. WebAuthn 은 IP 주소를 RP ID 로 받지 않는다 */
function rpOf(raw: IncomingMessage): { rpID: string; origin: string } {
  const origin = String(raw.headers.origin ?? (raw.headers.host ? `http://${raw.headers.host}` : ''));
  let host = '';
  try { host = new URL(origin).hostname; } catch { /* 아래에서 거절 */ }
  const allowed = (process.env.HJ_WEBAUTHN_RP_IDS ?? 'localhost').split(',').map((s) => s.trim()).filter(Boolean);
  if (!host || !allowed.includes(host)) {
    fail(400, 'PasskeyOrigin', `이 주소(${host || '알 수 없음'})에서는 패스키를 쓸 수 없습니다.`, `http://localhost:포트 로 여세요(패스키는 IP 주소에서 동작하지 않습니다). 다른 호스트 이름은 HJ_WEBAUTHN_RP_IDS 에 넣습니다.`);
  }
  return { rpID: host, origin };
}

async function noteCall(ctx: Ctx, fp: string) {
  const { s, n } = await loadNote(ctx, fp);
  const pc = s.calls.find((c) => callPda(c.vkey, c.arrival).equals(n.portCall)) ?? null;
  return { s, n, pc, portCall: n.portCall.toBase58() };
}

function receiptOf(ctx: Ctx, fp: string, portCall: string, n: Awaited<ReturnType<typeof noteCall>>['n'], vesselLabel: string | null, items: string) {
  const row = ctx.store.db.prepare('SELECT invoice_no, line FROM notes WHERE fp = ?').get(fp) as { invoice_no: string | null; line: number } | undefined;
  const receiptFile = n.receiptHash.some((b) => b !== 0) ? hex(n.receiptHash) : null;
  // 열쇠 이름 순서를 고정한 JSON. 이 바이트의 sha256 이 영수 내용 해시다
  const content = {
    faceUsd: Number(n.face) / 1e6, invoiceNo: row?.invoice_no ?? null, items, line: n.line, nonce: randomBytes(16).toString('hex'),
    note: fp, portCall, receiptFileSha256: receiptFile, synthetic: true, v: 1, vessel: vesselLabel, what: '물품 인수 확인',
  };
  const json = JSON.stringify(content, Object.keys(content).sort());
  return { content, json, hash: sha256(Buffer.from(json, 'utf8')) };
}

function activePasskey(ctx: Ctx, portCall: string): PasskeyRow | null {
  return (db(ctx).prepare('SELECT * FROM passkeys WHERE port_call = ? AND active = 1 ORDER BY created_ts DESC LIMIT 1').get(portCall) as PasskeyRow | undefined) ?? null;
}

function receiptView(r: ReceiptRow) {
  let receipt: unknown = null;
  try { receipt = JSON.parse(r.receipt_json); } catch { /* 그대로 */ }
  return {
    id: r.id, ts: r.ts, receiptHash: r.receipt_hash, assertionHash: r.assertion_hash, passkeyPubkeyHash: r.pubkey_hash, challenge: r.challenge,
    credentialId: r.credential_id, counter: r.counter, userVerified: Boolean(r.user_verified), receipt,
    verifiedBy: 'server' as const, onChain: false, precompile: { programId: SECP256R1_PROGRAM_ID.toBase58(), dataHex: r.precompile_data },
  };
}

async function status(ctx: Ctx, fp: string) {
  const { s, n, pc, portCall } = await noteCall(ctx, fp);
  const c = s.config!;
  const v = ctx.store.vessel(hex(n.vesselKey));
  const pk = activePasskey(ctx, portCall);
  const rows = db(ctx).prepare('SELECT * FROM passkey_receipts WHERE fp = ? ORDER BY id DESC').all(fp.toLowerCase()) as ReceiptRow[];
  const departed = Boolean(pc && pc.departure > 0n && bits(pc.departureVotes).length >= c.threshold && (pc.departureVotes & c.portAttestorMask) !== 0);
  return {
    fp: fp.toLowerCase(), portCall, vessel: { key: hex(n.vesselKey), label: v?.label ?? null }, arrival: pc ? Number(pc.arrival) : null, departed,
    passkey: pk ? { credentialId: pk.credential_id, pubkeyHash: pk.pubkey_hash, p256: pk.p256, rpId: pk.rp_id, label: pk.label, createdTs: pk.created_ts } : null,
    confirmations: rows.map(receiptView),
    verifiedBy: 'server' as const, onChain: false,
    note: '체인 밖 검증: 서버가 WebAuthn 확인 응답을 검증했습니다. 프로그램은 아직 이 서명을 검증하지 않습니다.',
  };
}

async function enrollOptions(ctx: Ctx, raw: IncomingMessage, fp: string) {
  const { rpID, origin } = rpOf(raw);
  const { n, portCall } = await noteCall(ctx, fp);
  const v = ctx.store.vessel(hex(n.vesselKey));
  const existing = activePasskey(ctx, portCall);
  const opts = await generateRegistrationOptions({
    rpName: '항적(시연)', rpID, userName: `합성 선장 ${v?.label ?? hex(n.vesselKey).slice(0, 8)}`,
    userDisplayName: `합성 선장(${v?.label ?? '합성선'} 기항)`, userID: sha256(Buffer.from(`hangjeok-master|${portCall}`)),
    attestationType: 'none', supportedAlgorithmIDs: [-7],
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    excludeCredentials: existing ? [{ id: existing.credential_id }] : [],
  });
  db(ctx).prepare('INSERT INTO passkey_challenges (challenge, kind, fp, port_call, rp_id, origin, expires) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(opts.challenge, 'enroll', fp.toLowerCase(), portCall, rpID, origin, Date.now() + CHALLENGE_MS);
  return opts;
}

function takeChallenge(ctx: Ctx, challenge: string, kind: string, fp: string): ChallengeRow {
  const row = db(ctx).prepare('SELECT * FROM passkey_challenges WHERE challenge = ?').get(challenge) as ChallengeRow | undefined;
  if (!row || row.kind !== kind) fail(400, 'PasskeyChallengeMismatch', '서버가 낸 도전값이 아닙니다(다른 내용에 서명했습니다).', '인수 확인 단추를 다시 누르세요.');
  if (row!.fp !== fp.toLowerCase()) fail(400, 'PasskeyChallengeMismatch', '다른 채권에 낸 도전값입니다.', '이 채권의 인수 확인 화면에서 다시 하세요.');
  if (row!.used) fail(409, 'PasskeyReplay', '이미 쓴 도전값입니다(같은 확인 응답을 다시 보냈습니다).', '인수 확인 단추를 다시 누르면 새 도전값을 받습니다.');
  if (row!.expires < Date.now()) fail(400, 'PasskeyChallengeExpired', '도전값이 만료됐습니다(5분).', '다시 누르세요.');
  return row!;
}
/** 도전값을 쓴 것으로 표시한다. 동시에 두 번 오면 하나만 된다 */
function burn(ctx: Ctx, challenge: string) {
  const r = db(ctx).prepare('UPDATE passkey_challenges SET used = 1 WHERE challenge = ? AND used = 0').run(challenge);
  if (Number(r.changes) !== 1) fail(409, 'PasskeyReplay', '이미 쓴 도전값입니다(같은 확인 응답을 다시 보냈습니다).', '다시 누르면 새 도전값을 받습니다.');
}
const clientChallenge = (resp: { response?: { clientDataJSON?: string } }) => {
  try { return JSON.parse(Buffer.from(String(resp?.response?.clientDataJSON ?? ''), 'base64url').toString('utf8')).challenge as string; } catch { return ''; }
};

async function enroll(ctx: Ctx, raw: IncomingMessage, fp: string, body: { response?: RegistrationResponseJSON }) {
  const { rpID, origin } = rpOf(raw);
  const resp = body?.response;
  if (!resp?.response?.attestationObject) fail(400, 'BadInput', '등록 응답(response)이 필요합니다.');
  const ch = takeChallenge(ctx, clientChallenge(resp!), 'enroll', fp);
  if (ch.rp_id !== rpID) fail(400, 'PasskeyOrigin', '등록을 시작한 주소와 다른 주소에서 왔습니다.');
  let v;
  try {
    v = await verifyRegistrationResponse({ response: resp!, expectedChallenge: ch.challenge, expectedOrigin: ch.origin, expectedRPID: rpID, requireUserVerification: false, supportedAlgorithmIDs: [-7] });
  } catch (e) {
    return fail(400, 'PasskeyInvalid', `패스키 등록 응답을 검증하지 못했습니다: ${e instanceof Error ? e.message : e}`, '다시 등록하세요.');
  }
  if (!v.verified) fail(400, 'PasskeyInvalid', '패스키 등록 응답이 맞지 않습니다.');
  burn(ctx, ch.challenge);
  const cred = v.registrationInfo!.credential;
  const key = decodeCredentialPublicKey(cred.publicKey);
  const x = key.get(cose.COSEKEYS.x as never) as Uint8Array | undefined;
  const y = (key as unknown as Map<number, unknown>).get(cose.COSEKEYS.y) as Uint8Array | undefined;
  const alg = key.get(cose.COSEKEYS.alg as never) as number | undefined;
  const crv = (key as unknown as Map<number, unknown>).get(cose.COSEKEYS.crv) as number | undefined;
  if (alg !== -7 || crv !== 1 || !x || !y) fail(400, 'PasskeyNotP256', '이 패스키는 P-256(ES256)이 아닙니다. secp256r1 사전 컴파일은 P-256 만 받습니다.');
  const p256 = compressP256({ x: x!, y: y! });
  const now = Math.floor(Date.now() / 1000);
  const label = `합성 선장 패스키 ${cred.id.slice(0, 6)}…`;
  const d = db(ctx);
  d.prepare('UPDATE passkeys SET active = 0 WHERE port_call = ?').run(ch.port_call);
  d.prepare('INSERT OR REPLACE INTO passkeys (credential_id, port_call, cose, p256, pubkey_hash, counter, rp_id, label, created_ts, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
    .run(cred.id, ch.port_call, Buffer.from(cred.publicKey).toString('base64'), p256.toString('hex'), sha256(p256).toString('hex'), cred.counter, rpID, label, now);
  const ts = await ctx.chain.now().catch(() => now);
  ctx.store.audit({ ts, fp: fp.toLowerCase(), subject: ch.port_call, role: 'public', action: 'passkey_enroll', label: `선장 패스키 등록(체인 밖, 시연: 합성 선장 · 공개 키 해시 ${sha256(p256).toString('hex').slice(0, 12)}…)`, tx: null, ok: 1, error: null });
  ctx.emit({ type: 'note', fp: fp.toLowerCase() });
  return { ok: true, ...(await status(ctx, fp)) };
}

async function receiptOptions(ctx: Ctx, raw: IncomingMessage, fp: string, body: { items?: string }) {
  const { rpID, origin } = rpOf(raw);
  const { n, pc, portCall } = await noteCall(ctx, fp);
  const st = await status(ctx, fp);
  if (st.departed) failProgram(422, 'VesselDeparted', { hint: '정박 중에만 선장 인수 확인을 받습니다.' });
  if (!pc) failProgram(422, 'PortCallUnattested');
  // 프로그램의 선장 서명(countersign_note)과 같은 규칙: 선지급 전(등록됨) 채권만
  if (n.status !== ST.REGISTERED) failProgram(422, 'BadStatus', { hint: '등록됨(선지급 전) 채권만 선장 인수 확인을 받습니다(선장 서명과 같은 규칙).' });
  const pk = activePasskey(ctx, portCall);
  if (!pk) fail(409, 'PasskeyNotEnrolled', '이 기항에 등록된 선장 패스키가 없습니다.', '먼저 "패스키 등록"을 하세요.');
  if (pk!.rp_id !== rpID) fail(400, 'PasskeyOrigin', `패스키는 ${pk!.rp_id} 에서 등록했습니다. 같은 주소로 여세요.`);
  const items = String(body?.items ?? '').trim().slice(0, 500) || '송장 줄의 물품을 받았습니다(합성)';
  const r = receiptOf(ctx, fp.toLowerCase(), portCall, n, st.vessel.label, items);
  const challenge = receiptChallenge(r.hash, n.portCall, n.fingerprint);
  const opts = await generateAuthenticationOptions({ rpID, challenge: new Uint8Array(challenge), allowCredentials: [{ id: pk!.credential_id }], userVerification: 'preferred' });
  db(ctx).prepare('INSERT INTO passkey_challenges (challenge, kind, fp, port_call, receipt_hash, receipt_json, rp_id, origin, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(opts.challenge, 'receipt', fp.toLowerCase(), portCall, r.hash.toString('hex'), r.json, rpID, origin, Date.now() + CHALLENGE_MS);
  return { options: opts, receipt: r.content, receiptHash: r.hash.toString('hex'), challengeHex: challenge.toString('hex'), formula: 'sha256(영수 내용 해시 ‖ 기항 계정 주소 ‖ 채권 지문)' };
}

async function confirmReceipt(ctx: Ctx, raw: IncomingMessage, fp: string, body: { response?: AuthenticationResponseJSON }) {
  const { rpID } = rpOf(raw);
  const resp = body?.response;
  if (!resp?.response?.signature || !resp.response.authenticatorData) fail(400, 'BadInput', '확인 응답(response)이 필요합니다.');
  const ch = takeChallenge(ctx, clientChallenge(resp!), 'receipt', fp);
  const { n, portCall } = await noteCall(ctx, fp);
  if (ch.port_call !== portCall) fail(400, 'PasskeyChallengeMismatch', '다른 기항에 낸 도전값입니다.');
  // 저장한 영수 내용에서 도전값을 다시 만들어 맞춘다(저장소의 값만 믿지 않는다)
  const expected = receiptChallenge(Buffer.from(ch.receipt_hash!, 'hex'), n.portCall, n.fingerprint);
  if (sha256(Buffer.from(ch.receipt_json!, 'utf8')).toString('hex') !== ch.receipt_hash || base64url(expected) !== ch.challenge) {
    fail(400, 'PasskeyChallengeMismatch', '도전값이 영수 내용·기항·채권 지문과 맞지 않습니다.');
  }
  const pk = db(ctx).prepare('SELECT * FROM passkeys WHERE credential_id = ? AND port_call = ? AND active = 1').get(resp!.id, portCall) as PasskeyRow | undefined;
  if (!pk) fail(400, 'PasskeyNotEnrolled', '이 기항에 등록된 선장 패스키가 아닙니다.', '등록한 패스키로 서명하세요.');
  const assertionHash = sha256(Buffer.concat([
    isoBase64URL.toBuffer(resp!.response.authenticatorData), isoBase64URL.toBuffer(resp!.response.clientDataJSON), isoBase64URL.toBuffer(resp!.response.signature),
  ])).toString('hex');
  if (db(ctx).prepare('SELECT 1 FROM passkey_receipts WHERE assertion_hash = ?').get(assertionHash)) fail(409, 'PasskeyReplay', '이미 받은 확인 응답입니다.');
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response: resp!, expectedChallenge: ch.challenge, expectedOrigin: ch.origin, expectedRPID: rpID, requireUserVerification: false,
      credential: { id: pk!.credential_id, publicKey: new Uint8Array(Buffer.from(pk!.cose, 'base64')), counter: pk!.counter },
    });
  } catch (e) {
    return fail(400, 'PasskeyInvalid', `패스키 확인 응답을 검증하지 못했습니다: ${e instanceof Error ? e.message : e}`, '다시 하세요.');
  }
  if (!v.verified) fail(400, 'PasskeyInvalid', '패스키 확인 응답이 맞지 않습니다.');
  burn(ctx, ch.challenge);

  // secp256r1 사전 컴파일 명령(프로그램 쪽이 만들어지면 같은 거래에 넣을 것). 만든 뒤 다시 풀어 Node 로 서명을 검증해 본다
  const authData = isoBase64URL.toBuffer(resp!.response.authenticatorData);
  const clientData = isoBase64URL.toBuffer(resp!.response.clientDataJSON);
  const built = secp256r1FromAssertion({
    authenticatorData: authData, clientDataJSON: clientData, signatureDer: isoBase64URL.toBuffer(resp!.response.signature),
    publicKey: Buffer.from(pk!.p256, 'hex'),
  });
  const parsed = parseSecp256r1InstructionData(built.instruction.data);
  const key = decodeCredentialPublicKey(new Uint8Array(Buffer.from(pk!.cose, 'base64'))) as unknown as Map<number, Uint8Array>;
  const jwk = { kty: 'EC', crv: 'P-256', x: Buffer.from(key.get(cose.COSEKEYS.x)!).toString('base64url'), y: Buffer.from(key.get(cose.COSEKEYS.y)!).toString('base64url') };
  if (!verifySig('sha256', parsed.message, { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, parsed.signature)) {
    throw new HttpError(500, { code: 'PrecompileSelfCheck', message: '사전 컴파일 명령의 서명을 다시 검증하지 못했습니다(서버 오류).' });
  }
  const now = Math.floor(Date.now() / 1000);
  const d = db(ctx);
  d.prepare('UPDATE passkeys SET counter = ? WHERE credential_id = ?').run(v.authenticationInfo.newCounter, pk!.credential_id);
  d.prepare(`INSERT INTO passkey_receipts (fp, port_call, credential_id, pubkey_hash, receipt_hash, assertion_hash, challenge, receipt_json, precompile_data, counter, user_verified, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    fp.toLowerCase(), portCall, pk!.credential_id, pk!.pubkey_hash, ch.receipt_hash!, assertionHash, ch.challenge, ch.receipt_json!,
    built.instruction.data.toString('hex'), v.authenticationInfo.newCounter, v.authenticationInfo.userVerified ? 1 : 0, now,
  );
  const ts = await ctx.chain.now().catch(() => now);
  ctx.store.audit({
    ts, fp: fp.toLowerCase(), subject: portCall, role: 'public', action: 'passkey_receipt',
    label: `선장 패스키 물품 인수 확인(체인 밖 검증: 서버가 검증, 시연: 합성 선장 · 영수 내용 해시 ${ch.receipt_hash!.slice(0, 12)}…)`, tx: null, ok: 1, error: null,
  });
  ctx.emit({ type: 'note', fp: fp.toLowerCase() });
  const row = d.prepare('SELECT * FROM passkey_receipts WHERE assertion_hash = ?').get(assertionHash) as ReceiptRow;
  return { ok: true, confirmation: receiptView(row) };
}

type Req = { params: Record<string, string>; body: any; role: RoleId; raw: IncomingMessage };
type RouteFn = (method: string, pattern: string, h: (r: Req) => Promise<unknown>) => void;
export function passkeyRoutes(route: RouteFn, ctx: Ctx) {
  route('GET', '/api/passkey/:fp', async (r) => status(ctx, r.params.fp));
  route('POST', '/api/passkey/:fp/enroll/options', async (r) => enrollOptions(ctx, r.raw, r.params.fp));
  route('POST', '/api/passkey/:fp/enroll', async (r) => enroll(ctx, r.raw, r.params.fp, r.body ?? {}));
  route('POST', '/api/passkey/:fp/receipt/options', async (r) => receiptOptions(ctx, r.raw, r.params.fp, r.body ?? {}));
  route('POST', '/api/passkey/:fp/receipt', async (r) => confirmReceipt(ctx, r.raw, r.params.fp, r.body ?? {}));
}
