// 7회차 추가 설정(ConfigExt)을 켠 원장: 서버가 풀 전에 init_config_ext 를 넣고, 켜진 규칙대로 경로가 바뀌는지 본다.
//   G-013 발주 회사 지문은 매입 금융회사 키(.data/keys/financier-hmac.key, 0600)로 심사 자리 1·2만 넣는다. 업체가 지문을 보내면 거절
//   G-006 서류 대조는 자리 1·2만(자리 0 거절)
//   G-018 업체의 감액 동의 행동(선지급 전이면 거절)
//   G-008 은행 입금일을 적는 입금 확인 경로(attest-paid + paidOn)
//   P2: 보류(G-007, 보류 상한을 켠다)와 금융 미사용 표시(G-009)는 선지급을 막고, 켜지 않은 질문별 서명·매입 승인은 FeatureOff
//   P3: 켜지 않은 업체 부채·수수료 인출은 FeatureOff, 되사기·상각 뒤 회수는 손실·상태를 본다(손실 흐름 전체는 programs 의 ext_p3 시험)
// 다른 시험(api·scene)은 추가 설정을 넣지 않는다(모두 꺼짐 = 지금까지와 같다).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { groupKey, ST } from '@hangjeok/lib';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';
import { DEBTORS } from '../src/bootstrap.ts';

const DATA = join(APP_ROOT, '.data', 'test-ext-p1');
const SPD = 2;
let app: App;

type Res = { status: number; json: any };
async function api(method: 'GET' | 'POST', path: string, role = 'public', body?: unknown): Promise<Res> {
  const r = await fetch(app.url + path, {
    method, headers: { 'X-Role': role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* */ }
  return { status: r.status, json };
}
const get = (p: string, role?: string) => api('GET', p, role);
const post = (p: string, role: string, body: unknown = {}) => api('POST', p, role, body);
function ok(r: Res, what: string) {
  assert.ok(r.status === 200 && r.json?.ok !== false, `${what} 실패: ${r.status} ${JSON.stringify(r.json?.error ?? r.json)?.slice(0, 800)}`);
  return r.json;
}
function rejected(r: Res, code: string) {
  assert.equal(r.json?.ok, false, `거절돼야 한다: ${JSON.stringify(r.json)?.slice(0, 400)}`);
  assert.equal(r.json.error.code, code, `오류 이름: ${JSON.stringify(r.json.error).slice(0, 600)}`);
  assert.match(r.json.error.message ?? '', /[가-힣]/);
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngSha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({
    profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: SPD, seedHistory: false,
    ext: { docAttestorMask: 0b110, debtorKeyByFinancier: true, requireSupplierConsent: true, holdMaxSecs: 30 * 86_400 },
  });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null, `시연 준비 실패: ${app.ctx.seedError}`);
});

after(async () => { await app?.stop(); });

test('추가 설정이 풀 전에 한 번 들어갔고, 합성 첫 거래는 매입 금융회사가 지문을 넣은 뒤 닫혔다', async () => {
  const c = (await app.ctx.chain.config())!;
  assert.equal(c.extSet, true);
  assert.equal(c.docAttestorMask, 0b110);
  assert.equal(c.debtorKeyByFinancier, true);
  assert.equal(c.requireSupplierConsent, true);
  assert.equal(c.overdueAdminOnly, false);
  assert.equal(c.depositAtExitNav, false);
  // 매입 금융회사 키 파일: 0600, 32바이트
  const keyFile = join(DATA, 'keys', 'financier-hmac.key');
  assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  const fkey = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'hex');
  assert.equal(fkey.length, 32);
  // 합성 첫 거래(관리회사 M): 체인의 발주 회사 지문은 매입 금융회사 키로 만든 값이다(회원 공유 키로 만든 값이 아니다)
  const s = await app.ctx.chain.snapshot(0);
  const closed = [...s.notes.values()];
  assert.equal(closed.length, 1);
  assert.ok(closed[0].debtorKey.equals(groupKey(DEBTORS.M.companyNo, fkey)));
  assert.ok(!closed[0].debtorKey.equals(groupKey(DEBTORS.M.companyNo)));
  assert.equal(closed[0].debtorConfirmed, true);
});

test('G-013·G-006: 업체는 지문을 보내지 못하고, 지문은 심사 자리 1·2가, 대조 서명은 자리 1·2만', async () => {
  const pr = ok(await post('/api/permits', 'supplierA', {
    permitNo: 'SYN-EXT-0001', bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-EXT', vesselName: '합성선 S-01', nationality: '라이베리아', totalUsd: 5_000,
    master: { title: '선장', name: 'MASTER S-01(합성)', receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  }), '허가서');
  const input = { permitKey: pr.permitKey, line: 1, debtorName: DEBTORS.M.name, faceUsd: 5_000, dueDays: 60, recipient: 'buyer', invoiceNo: 'EXT-0001' };
  // 업체가 지문을 직접 보내면 거절(프로그램도 같은 오류로 거절한다)
  const withKey = await post('/api/notes', 'supplierA', { ...input, debtorKey: 'ab'.repeat(32) });
  assert.equal(withKey.status, 422);
  rejected(withKey, 'DebtorKeyBySupplier');
  // 이름만 보내면 등록된다. 체인의 지문 칸은 비어 있고 업체는 지문을 받지 않는다
  const reg = ok(await post('/api/notes', 'supplierA', input), '등록');
  const fp: string = reg.note.fp;
  assert.equal(reg.note.debtor.key, null);
  assert.equal(reg.note.debtor.label, DEBTORS.M.name);
  // 업체·운영자(자리 0)는 지문을 넣지 못한다
  for (const role of ['supplierA', 'att0']) {
    const r = await post(`/api/notes/${fp}/debtor-key`, role);
    assert.equal(r.status, 403, role);
    rejected(r, 'RoleNotAllowed');
  }
  ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', dataUrl: PNG, sha256: pngSha }), '인수증');
  const dk = ok(await post(`/api/notes/${fp}/debtor-key`, 'att2'), '지문 넣기(자리 2)');
  const fkey = Buffer.from(readFileSync(join(DATA, 'keys', 'financier-hmac.key'), 'utf8').trim(), 'hex');
  assert.equal(dk.note.debtor.key, groupKey(DEBTORS.M.companyNo, fkey).toString('hex'));
  // 자리 0의 대조 서명은 이 설정에서 거절(서류 대조 자리 고정)
  const z = await post(`/api/notes/${fp}/verify`, 'att0', {});
  rejected(z, 'SeatNotAllowed');
  ok(await post(`/api/notes/${fp}/verify`, 'att1', {}), '대조 1');
  // 대조 서명이 하나라도 들어오면 지문은 더 못 바꾼다
  rejected(await post(`/api/notes/${fp}/debtor-key`, 'att2'), 'BadStatus');
  const v2 = ok(await post(`/api/notes/${fp}/verify`, 'att2', {}), '대조 2');
  assert.equal(v2.note.debtor.confirmed, true);
  // G-018: 선지급 전에는 감액 동의를 받지 않는다(프로그램 BadStatus). 남의 채권이면 403
  rejected(await post(`/api/notes/${fp}/consent-short`, 'supplierA', { minRepaidUsd: 4_000 }), 'BadStatus');
  assert.equal((await post(`/api/notes/${fp}/consent-short`, 'supplierB', { minRepaidUsd: 4_000 })).status, 403);
});

test('P2: 보류는 선지급을 막고 풀면 된다, 금융 미사용 표시는 되돌리지 않는다, 꺼진 질문별 서명·매입 승인은 FeatureOff', async () => {
  const pr = ok(await post('/api/permits', 'supplierA', {
    permitNo: 'SYN-EXT-0002', bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-EXT2', vesselName: '합성선 S-01', nationality: '라이베리아', totalUsd: 5_000,
    master: { title: '선장', name: 'MASTER S-01(합성)', receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  }), '허가서');
  const reg = ok(await post('/api/notes', 'supplierA', { permitKey: pr.permitKey, line: 1, debtorName: DEBTORS.M.name, faceUsd: 5_000, dueDays: 60, recipient: 'buyer', invoiceNo: 'EXT-0002' }), '등록');
  const fp: string = reg.note.fp;
  ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', dataUrl: PNG, sha256: pngSha }), '인수증');
  ok(await post(`/api/notes/${fp}/debtor-key`, 'att1'), '지문');
  ok(await post(`/api/notes/${fp}/verify`, 'att1', {}), '대조 1');
  ok(await post(`/api/notes/${fp}/verify`, 'att2', {}), '대조 2');
  // 켜지 않은 칸의 명령
  rejected(await post(`/api/notes/${fp}/question-doc`, 'supplierA', { q: 5, sha256: 'ef'.repeat(32) }), 'FeatureOff');
  rejected(await post(`/api/notes/${fp}/attest-question`, 'att1', { q: 7 }), 'FeatureOff');
  rejected(await post(`/api/notes/${fp}/approve`, 'att1', { validDays: 1 }), 'FeatureOff');
  // 보류: 관리자만. 보류 중에는 선지급하지 않는다
  assert.equal((await post(`/api/notes/${fp}/hold`, 'supplierA', { kind: 2 })).status, 403);
  ok(await post(`/api/notes/${fp}/hold`, 'admin', { kind: 2 }), '보완 대기');
  const held = (await app.ctx.chain.snapshot(0)).notes.get(fp)!;
  assert.equal(held.hold, 2);
  rejected(await post(`/api/notes/${fp}/advance`, 'admin'), 'OnHold');
  ok(await post(`/api/notes/${fp}/clear-hold`, 'admin', {}), '보류 풀기');
  rejected(await post(`/api/notes/${fp}/clear-hold`, 'admin', {}), 'NotOnHold');
  // 금융 미사용: 남의 업체는 403, 주인이 표시하면 선지급하지 않는다
  assert.equal((await post(`/api/notes/${fp}/no-finance`, 'supplierB')).status, 403);
  ok(await post(`/api/notes/${fp}/no-finance`, 'supplierA'), '금융 미사용');
  assert.equal((await app.ctx.chain.snapshot(0)).notes.get(fp)!.noFinance, true);
  rejected(await post(`/api/notes/${fp}/advance`, 'admin'), 'MarkedNoFinance');
});

test('P3: 업체 부채·수수료 인출은 켜지 않으면 FeatureOff, 손실 없는 채권의 되사기·정상 상환 채권의 회수는 거절', async () => {
  const s = await app.ctx.chain.snapshot(0);
  const closed = [...s.notes.values()].find((n) => n.status === ST.REPAID)!;
  assert.ok(closed, '합성 첫 거래(상환 끝)');
  const fp = closed.fingerprint.toString('hex');
  assert.equal(closed.lossSenior + closed.lossJunior, 0n);
  // 되사기 대금: 관리자만(업체 서명은 서버의 업체 시험 키). 진 손실이 없으면 BuybackExceedsLoss
  assert.equal((await post(`/api/notes/${fp}/buyback`, 'supplierA', { amountUsd: 1 })).status, 403);
  rejected(await post(`/api/notes/${fp}/buyback`, 'admin', { amountUsd: 1 }), 'BuybackExceedsLoss');
  // 업체 부채(debtOffset)·수수료 수령인(feeRecipient)은 이 원장에서 꺼져 있다
  rejected(await post(`/api/notes/${fp}/book-debt`, 'admin'), 'FeatureOff');
  const w = await post('/api/admin/withdraw-fees', 'admin', { amountUsd: 1 });
  assert.equal(w.status, 409);
  rejected(w, 'FeatureOff');
  assert.equal((await post('/api/admin/withdraw-fees', 'supplierA', { amountUsd: 1 })).status, 403);
  // 상각 뒤 회수는 상각한 채권에만
  rejected(await post(`/api/notes/${fp}/recover`, 'admin', { amountUsd: 1 }), 'BadStatus');
});
