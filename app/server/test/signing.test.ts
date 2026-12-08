// 지갑 서명 모드(G-025)와 선장 패스키 인수 확인(G-033, 체인 밖 검증) API 시험. 실제 검증기(시험 포트)에서 돈다.
//   지갑: 시험 안에서 만든 Ed25519 키(모의 지갑)가 서명한다. 실제 지갑 앱은 쓰지 않았다.
//   패스키: 시험 안의 소프트웨어 인증기(P-256 키, attestation 'none')가 만든 응답이다. 실제 휴대전화·실제 선장이 아니다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { PROGRAM_ID, secp256r1 } from '@hangjeok/lib';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';

const DATA = join(APP_ROOT, '.data', 'test-signing');
let app: App;

type Res = { status: number; json: any };
async function api(method: 'GET' | 'POST', path: string, role = 'public', body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const r = await fetch(app.url + path, {
    method, headers: { 'X-Role': role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* 글 */ }
  return { status: r.status, json };
}
const walletHeaders = (w: Keypair) => ({ 'X-Sign-Mode': 'wallet', 'X-Wallet': w.publicKey.toBase58(), 'X-Wallet-Kind': 'mock' });
const ok = (r: Res, what: string) => { assert.ok(r.status === 200 && r.json?.ok !== false, `${what}: ${r.status} ${JSON.stringify(r.json)?.slice(0, 800)}`); return r.json; };
const korean = (s: string | undefined) => assert.match(s ?? '', /[가-힣]/);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngSha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');

/** 지갑이 하는 일: 받은 거래에 자기 서명만 더한다(모의 지갑) */
function walletSign(b64: string, w: Keypair, edit?: (t: Transaction) => void): string {
  const t = Transaction.from(Buffer.from(b64, 'base64'));
  edit?.(t);
  t.partialSign(w);
  return t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: 2, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null, `시연 준비 실패: ${app.ctx.seedError}`);
});
after(async () => { await app?.stop(); });

const wallet = Keypair.generate();
let permitKey = '';
let fp = '';
const noteInput = () => ({ permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 4_000, dueDays: 60, recipient: 'buyer', invoiceNo: 'W-0001' });

test('지갑: 서버가 수수료 키로 먼저 서명한 거래를 돌려주고, 회원이 아닌 지갑의 등록은 프로그램이 거절한다', async () => {
  const W = walletHeaders(wallet);
  const pr = ok(await api('POST', '/api/permits', 'supplierA', {
    permitNo: 'SYN-WALLET-0001', bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-W', vesselName: '합성선 S-01', nationality: '라이베리아', totalUsd: 8_000,
    master: { title: '선장', name: 'MASTER S-01(합성)', receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  }, W), '허가서');
  permitKey = pr.permitKey;
  const info = ok(await api('GET', '/api/wallet/info'), '지갑 정보');
  assert.equal(info.cluster, 'solana:localnet');

  const b = await api('POST', '/api/notes', 'supplierA', noteInput(), W);
  assert.equal(b.status, 202, JSON.stringify(b.json));
  const need = b.json.needsSignature;
  assert.equal(need.wallet, wallet.publicKey.toBase58());
  assert.equal(need.feePayer, info.feePayer);
  // 지갑 계정에 SOL 이 없으니 임대료 보충 이체가 앞에 붙는다(서버 수수료 키가 낸다)
  assert.ok(need.topUpLamports > 0);
  assert.deepEqual(need.instructions.map((i: any) => `${i.program}:${i.name}`), ['system:transfer', 'hangjeok:register_note']);
  const t = Transaction.from(Buffer.from(need.tx, 'base64'));
  assert.equal(t.feePayer!.toBase58(), info.feePayer);
  const sigs = new Map(t.signatures.map((s) => [s.publicKey.toBase58(), s.signature]));
  assert.ok(sigs.get(info.feePayer), '수수료 키 서명이 있어야 한다');
  assert.equal(sigs.get(wallet.publicKey.toBase58()), null, '지갑 서명 자리는 비어 있어야 한다');
  assert.equal(t.instructions[1].programId.toBase58(), PROGRAM_ID.toBase58());
  assert.ok(t.instructions[1].keys.some((k) => k.pubkey.equals(wallet.publicKey) && k.isSigner));

  const s = await api('POST', '/api/tx/submit', 'supplierA', { id: need.id, tx: walletSign(need.tx, wallet) }, W);
  assert.equal(s.status, 422, JSON.stringify(s.json));
  assert.equal(s.json.ok, false);
  // 회원 계정(PDA)이 없다: Anchor 가 계정을 풀지 못해 거절한다
  assert.match(`${s.json.error.code} ${s.json.error.message}`, /AccountNotInitialized|회원|member/i, JSON.stringify(s.json.error));
});

test('지갑: 관리자가 회원으로 등록한 뒤 서명한 등록이 들어가고, 바꾼 거래·빈 서명·두 번 보내기·모르는 요청은 받지 않는다', async () => {
  const W = walletHeaders(wallet);
  // 관리자가 아닌 역할은 403
  assert.equal((await api('POST', '/api/wallet/members', 'supplierA', { wallet: wallet.publicKey.toBase58(), roleId: 'supplierA', kind: 'mock' })).status, 403);
  ok(await api('POST', '/api/wallet/members', 'admin', { wallet: wallet.publicKey.toBase58(), roleId: 'supplierA', kind: 'mock' }), '회원 등록');
  const info = ok(await api('GET', '/api/wallet/info'), '지갑 정보');
  const m = info.members.find((x: any) => x.pubkey === wallet.publicKey.toBase58());
  assert.equal(m.onChain, true);
  assert.equal(m.active, true);
  assert.match(m.label, /모의 지갑/);

  const b = await api('POST', '/api/notes', 'supplierA', noteInput(), W);
  assert.equal(b.status, 202);
  const need = b.json.needsSignature;
  // 1) 지갑이 명령 데이터를 바꾸면(액면 바이트) 받지 않는다
  const bad = await api('POST', '/api/tx/submit', 'supplierA', { id: need.id, tx: walletSign(need.tx, wallet, (t) => { const d = Buffer.from(t.instructions.at(-1)!.data); d[d.length - 40] ^= 1; t.instructions.at(-1)!.data = d; }) }, W);
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'TxMismatch');
  assert.match(bad.json.error.message, /명령 \d+의 데이터가 다릅니다/);
  korean(bad.json.error.hint);
  // 2) 명령을 하나 더 붙여도 받지 않는다
  const extra = await api('POST', '/api/tx/submit', 'supplierA', {
    id: need.id, tx: walletSign(need.tx, wallet, (t) => { t.add(SystemProgram.transfer({ fromPubkey: new PublicKey(need.feePayer), toPubkey: wallet.publicKey, lamports: 1_000_000_000 })); }),
  }, W);
  assert.equal(extra.status, 400);
  assert.equal(extra.json.error.code, 'TxMismatch');
  // 3) 지갑 서명 없이 보내면 받지 않는다
  const unsigned = await api('POST', '/api/tx/submit', 'supplierA', { id: need.id, tx: need.tx }, W);
  assert.equal(unsigned.json.error.code, 'WalletSignatureMissing');
  // 4) 엉뚱한 64바이트를 지갑 서명 자리에 넣으면 받지 않는다
  const forged = Transaction.from(Buffer.from(need.tx, 'base64'));
  forged.addSignature(wallet.publicKey, randomBytes(64));
  const fake = await api('POST', '/api/tx/submit', 'supplierA', { id: need.id, tx: forged.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64') }, W);
  assert.equal(fake.json.error.code, 'WalletSignatureInvalid');
  // 5) 바르게 서명하면 들어간다. 업체는 지갑 공개 키다
  const good = ok(await api('POST', '/api/tx/submit', 'supplierA', { id: need.id, tx: walletSign(need.tx, wallet) }, W), '지갑 서명 등록');
  fp = good.note.fp;
  assert.equal(good.note.status, 'registered');
  assert.equal(good.note.supplier.pubkey, wallet.publicKey.toBase58());
  // 6) 같은 요청을 다시 보내면 409, 모르는 요청은 404
  assert.equal((await api('POST', '/api/tx/submit', 'supplierA', { id: need.id, tx: walletSign(need.tx, wallet) }, W)).json.error.code, 'TxAlreadySubmitted');
  assert.equal((await api('POST', '/api/tx/submit', 'supplierA', { id: 'nope', tx: need.tx }, W)).json.error.code, 'TxNotPending');
  // 시연 키 모드(머리글 없음)에서는 같은 역할도 서버의 업체 A 키다. 지갑의 채권은 이름표로 보인다
  const detail = ok(await api('GET', `/api/notes/${fp}`, 'public'), '채권');
  assert.match(detail.supplier.label ?? detail.note?.supplier?.label ?? '', /모의 지갑/);
  const mineW = ok(await api('GET', '/api/notes?supplier=supplierA', 'supplierA', undefined, W), '지갑 업체 채권');
  assert.ok(mineW.some((n: any) => n.fp === fp));
  const mineDemo = ok(await api('GET', '/api/notes?supplier=supplierA', 'supplierA'), '시연 키 업체 채권');
  assert.ok(!mineDemo.some((n: any) => n.fp === fp));
  // 시간선에 지갑 서명 거래가 남는다
  assert.ok(detail.timeline.some((t: any) => t.action === 'register_note' && t.ok));
});

test('지갑: 서명하지 않음(cancel)은 거래 없이 거절로 끝나고, 인수증 해시 붙이기도 지갑 서명으로 들어간다', async () => {
  const W = walletHeaders(wallet);
  const b = await api('POST', `/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', dataUrl: PNG, sha256: pngSha }, W);
  assert.equal(b.status, 202);
  // 임대료 보충은 이제 붙지 않는다(지갑에 남은 SOL 이 있다)
  assert.deepEqual(b.json.needsSignature.instructions.map((i: any) => i.name), ['attach_receipt']);
  const c = await api('POST', '/api/tx/cancel', 'supplierA', { id: b.json.needsSignature.id }, W);
  assert.equal(c.status, 422);
  assert.equal(c.json.error.code, 'WalletDeclined');
  const b2 = await api('POST', `/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', dataUrl: PNG, sha256: pngSha }, W);
  const r = ok(await api('POST', '/api/tx/submit', 'supplierA', { id: b2.json.needsSignature.id, tx: walletSign(b2.json.needsSignature.tx, wallet) }, W), '인수증');
  assert.equal(r.note.receiptAttached, true);
  // 다른 지갑 머리글로는 이 채권의 업체가 아니다(서버가 먼저 403)
  const other = Keypair.generate();
  const o = await api('POST', `/api/notes/${fp}/files`, 'supplierA', { kind: 'po', name: '발주서.png', dataUrl: PNG, sha256: pngSha }, walletHeaders(other));
  assert.equal(o.status, 403);
});

// ───────── 패스키(소프트웨어 인증기) ─────────
const ORIGIN = 'http://localhost:5173';
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest();
class SoftAuthenticator {
  readonly id = randomBytes(16);
  readonly key: { privateKey: KeyObject; publicKey: KeyObject } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  counter = 0;
  get xy() { const j = this.key.publicKey.export({ format: 'jwk' }); return { x: Buffer.from(j.x!, 'base64url'), y: Buffer.from(j.y!, 'base64url') }; }
  create(opts: any, origin = ORIGIN) {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: opts.challenge, origin, crossOrigin: false }));
    const coseKey = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, this.xy.x], [-3, this.xy.y]]));
    const len = Buffer.alloc(2); len.writeUInt16BE(this.id.length);
    const authData = Buffer.concat([sha(opts.rp.id), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, this.id, Buffer.from(coseKey)]);
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]) as never);
    return { id: b64u(this.id), rawId: b64u(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] } };
  }
  get(rpId: string, challenge: string, origin = ORIGIN) {
    this.counter++;
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
    const c = Buffer.alloc(4); c.writeUInt32BE(this.counter);
    const authenticatorData = Buffer.concat([sha(rpId), Buffer.from([0x05]), c]);
    const signature = sign('sha256', Buffer.concat([authenticatorData, sha(clientDataJSON)]), this.key.privateKey);
    return { id: b64u(this.id), rawId: b64u(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature) } };
  }
}
const pk = (path: string, body: unknown = {}) => api('POST', path, 'public', body, { Origin: ORIGIN });

test('패스키: IP 주소에서는 쓰지 않고, 등록하면 기항에 P-256 공개 키(압축)가 묶인다', async () => {
  const ip = await api('POST', `/api/passkey/${fp}/enroll/options`, 'public', {}, { Origin: 'http://127.0.0.1:5173' });
  assert.equal(ip.status, 400);
  assert.equal(ip.json.error.code, 'PasskeyOrigin');
  const auth = new SoftAuthenticator();
  const o = ok(await pk(`/api/passkey/${fp}/enroll/options`), '등록 선택지');
  assert.equal(o.rp.id, 'localhost');
  assert.deepEqual(o.pubKeyCredParams.map((p: any) => p.alg), [-7]);
  const e = ok(await pk(`/api/passkey/${fp}/enroll`, { response: auth.create(o) }), '등록');
  const compressed = secp256r1.compressP256(auth.xy);
  assert.equal(e.passkey.p256, compressed.toString('hex'));
  assert.equal(e.passkey.pubkeyHash, sha(compressed).toString('hex'));
  assert.equal(e.verifiedBy, 'server');
  assert.equal(e.onChain, false);
  (globalThis as any).__auth = auth;
});

test('패스키: 다른 도전값에 서명하면 거절, 맞는 확인은 서버가 검증해 해시 셋을 남기고, 같은 확인 응답을 다시 보내면 거절한다', async () => {
  const auth: SoftAuthenticator = (globalThis as any).__auth;
  const o = ok(await pk(`/api/passkey/${fp}/receipt/options`, { items: '식료품 12상자(합성)' }), '인수 확인 선택지');
  // 도전값 = sha256(영수 내용 해시 ‖ 기항 주소 ‖ 채권 지문), 영수 내용 해시 = sha256(열쇠 이름 순서 JSON)
  const json = JSON.stringify(o.receipt, Object.keys(o.receipt).sort());
  assert.equal(o.receiptHash, sha(json).toString('hex'));
  const st = ok(await api('GET', `/api/passkey/${fp}`), '상태');
  const expected = secp256r1.receiptChallenge(Buffer.from(o.receiptHash, 'hex'), new PublicKey(st.portCall), Buffer.from(fp, 'hex'));
  assert.equal(o.challengeHex, expected.toString('hex'));
  assert.equal(o.options.challenge, b64u(expected));

  // 1) 다른 도전값(서버가 내지 않은 값)에 서명 → 거절
  const wrong = await pk(`/api/passkey/${fp}/receipt`, { response: auth.get('localhost', b64u(randomBytes(32))) });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.error.code, 'PasskeyChallengeMismatch');
  korean(wrong.json.error.message);
  // 2) 맞는 도전값이라도 다른 origin 이면 검증 실패
  const badOrigin = await pk(`/api/passkey/${fp}/receipt`, { response: auth.get('localhost', o.options.challenge, 'http://localhost:9999') });
  assert.equal(badOrigin.json.error.code, 'PasskeyInvalid');
  // 3) 맞는 확인
  const resp = auth.get('localhost', o.options.challenge);
  const good = ok(await pk(`/api/passkey/${fp}/receipt`, { response: resp }), '인수 확인');
  const c = good.confirmation;
  assert.equal(c.verifiedBy, 'server');
  assert.equal(c.onChain, false);
  assert.equal(c.receiptHash, o.receiptHash);
  assert.equal(c.passkeyPubkeyHash, sha(secp256r1.compressP256(auth.xy)).toString('hex'));
  const ad = Buffer.from(resp.response.authenticatorData, 'base64url'), cd = Buffer.from(resp.response.clientDataJSON, 'base64url'), sg = Buffer.from(resp.response.signature, 'base64url');
  assert.equal(c.assertionHash, sha(Buffer.concat([ad, cd, sg])).toString('hex'));
  // 사전 컴파일 명령: 공개 키 = 등록한 키(압축), 내용 = authenticatorData ‖ sha256(clientDataJSON), 낮은 S
  const p = secp256r1.parseSecp256r1InstructionData(Buffer.from(c.precompile.dataHex, 'hex'));
  assert.deepEqual(p.publicKey, secp256r1.compressP256(auth.xy));
  assert.deepEqual(p.message, Buffer.concat([ad, sha(cd)]));
  assert.ok(BigInt('0x' + p.signature.subarray(32).toString('hex')) <= secp256r1.P256_HALF_N);
  // 4) 같은 확인 응답을 다시 보내면 거절(도전값은 한 번만 쓴다)
  const replay = await pk(`/api/passkey/${fp}/receipt`, { response: resp });
  assert.equal(replay.status, 409);
  assert.equal(replay.json.error.code, 'PasskeyReplay');
  // 5) 시간선과 상태에 남는다(체인 밖)
  const st2 = ok(await api('GET', `/api/passkey/${fp}`), '상태 2');
  assert.equal(st2.confirmations.length, 1);
  const detail = ok(await api('GET', `/api/notes/${fp}`), '채권');
  assert.ok(detail.timeline.some((t: any) => t.action === 'passkey_receipt' && /체인 밖 검증/.test(t.label)));

  // 6) 서버가 만든 사전 컴파일 명령을 로컬 검증기에 그대로 보내면 들어간다(서명 검증은 검증기가 한다). 내용을 한 바이트 바꾸면 거절된다
  const conn = app.ctx.chain.conn;
  const payer = app.ctx.keys.admin;
  const send = async (data: Buffer) => {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    const t = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(secp256r1.secp256r1Instruction(secp256r1.parseSecp256r1InstructionData(data)));
    t.sign(payer);
    try { await conn.sendRawTransaction(t.serialize(), { preflightCommitment: 'confirmed' }); return true; } catch { return false; }
  };
  const data = Buffer.from(c.precompile.dataHex, 'hex');
  assert.equal(await send(data), true, '검증기가 사전 컴파일 명령을 받아야 한다');
  const tampered = Buffer.from(data); tampered[tampered.length - 1] ^= 1;
  assert.equal(await send(tampered), false, '내용을 바꾸면 검증기가 거절해야 한다');
});
