// API 시험: 실제 검증기(시험 포트 18899 등)를 띄우고 HTTP 로 흐름과 거절을 돈다.
//   업체 허가서·송장 줄 → 심사 담당 1·2 대조 → 운영자 선지급 → 은행 CSV 대조·반영 → 닫힘(풀 현금·배·채무자 점수 변화)
//   거절: 대조 전 선지급(NoEvidence), 같은 줄 두 번(AlreadyInUse), 반영 기간 전 남의 연체 표시(PostingLagNotOver 또는 연체 원금만),
//         승인 전 투자자의 예치(AccountFrozen 0x11)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';

const DATA = join(APP_ROOT, '.data', 'test-api');
const SPD = 2;
let app: App;

type Res = { status: number; json: any; text: string; headers: Headers };
async function api(method: 'GET' | 'POST', path: string, role = 'public', body?: unknown): Promise<Res> {
  const r = await fetch(app.url + path, {
    method, headers: { 'X-Role': role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* CSV 등 */ }
  return { status: r.status, json, text, headers: r.headers };
}
const get = (p: string, role?: string) => api('GET', p, role);
const post = (p: string, role: string, body: unknown = {}) => api('POST', p, role, body);
const REVIEW = { q2: true, q3: true, q5: true, q7: true, ext: true };
const korean = (s: string | undefined) => assert.match(s ?? '', /[가-힣]/, `한국어 문장이 아니다: ${s}`);
function rejected(r: Res, code: string) {
  assert.equal(r.json?.ok, false, `거절돼야 한다: ${JSON.stringify(r.json)?.slice(0, 400)}`);
  assert.equal(r.json.error.code, code, `오류 이름: ${JSON.stringify(r.json.error).slice(0, 600)}`);
  korean(r.json.error.message);
  korean(r.json.error.hint);
}
function ok(r: Res, what: string) {
  assert.ok(r.status === 200 && r.json?.ok !== false, `${what} 실패: ${r.status} ${JSON.stringify(r.json?.error ?? r.json)?.slice(0, 800)}`);
  return r.json;
}
const chainNow = async () => (await get('/api/health')).json.chainTime as number;
async function waitChain(ts: number) {
  for (;;) { if ((await chainNow()) > ts) return; await new Promise((r) => setTimeout(r, 300)); }
}
// 1×1 PNG(합성 시험 그림)
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngSha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');

async function permit(permitNo: string, totalUsd: number, role = 'supplierA', vessel = 'S-01') {
  const r = await post('/api/permits', role, {
    permitNo, bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-TEST', vesselName: `합성선 ${vessel}`, nationality: '라이베리아', totalUsd,
    master: { title: '선장', name: `MASTER ${vessel}(합성)`, receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  });
  return ok(r, '허가서');
}

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: SPD, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null, `시연 준비 실패: ${app.ctx.seedError}`);
});

after(async () => { await app?.stop(); });

test('상태·역할·설정·풀', async () => {
  const h = (await get('/api/health')).json;
  assert.equal(h.validatorUp, true);
  assert.equal(h.programDeployed, true);
  assert.equal(h.configReady, true);
  assert.equal(h.seeded, true);
  assert.equal(h.demo.secondsPerDay, SPD);
  const roles = (await get('/api/roles')).json;
  for (const id of ['admin', 'att1', 'att2', 'supplierA', 'supplierB', 'investor', 'investor2', 'junior', 'public']) assert.ok(roles.some((r: any) => r.id === id), id);
  assert.equal(roles.find((r: any) => r.id === 'public').pubkey, null);
  assert.equal(roles.find((r: any) => r.id === 'investor').member.investorApproved, true);
  assert.equal(roles.find((r: any) => r.id === 'investor2').member.investorApproved, false);
  const params = (await get('/api/params')).json;
  const fee = params.find((p: any) => p.key === 'feePeriod');
  assert.equal(fee.value, 60 * SPD);
  assert.match(fee.display, /60일\(시연 2분\)/);
  const pool = (await get('/api/pool')).json;
  assert.equal(pool.poolCash.usd, 2_400_000);
  assert.equal(pool.juniorCash.usd, 600_000);
});

test('흐름: 허가서 → 송장 줄 → 대조 두 사람 → 선지급 → 은행 내역 대조·반영 → 닫힘', async () => {
  const pr = await permit('SYN-TEST-0001', 10_000);
  assert.match(pr.permitKey, /^[0-9a-f]{64}$/);
  // 허가번호는 가려서 보인다(전체는 그 업체와 운영자만)
  assert.match(pr.permitNoMasked, /\*/);
  assert.ok(!pr.permitNoMasked.includes('0001'), pr.permitNoMasked);
  // 역할이 맞지 않으면 403
  const wrong = await post('/api/notes', 'investor', { permitKey: pr.permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 10_000, dueDays: 60, recipient: 'owner' });
  assert.equal(wrong.status, 403);
  korean(wrong.json.error.message);

  const input = { permitKey: pr.permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 10_000, dueDays: 60, recipient: 'owner', invoiceNo: 'T-0001' };
  const reg = ok(await post('/api/notes', 'supplierA', input), '등록');
  const fp: string = reg.note.fp;
  assert.match(fp, /^[0-9a-f]{64}$/);
  assert.equal(reg.note.status, 'registered');
  assert.equal(reg.note.debtor.label, '관리회사 M(합성)');

  // 거절: 같은 허가 건의 같은 줄을 두 번
  const dup = await post('/api/notes', 'supplierA', input);
  assert.equal(dup.status, 422);
  rejected(dup, 'AlreadyInUse');

  // 거절: 대조 전 선지급 — 화면 예측과 프로그램 둘 다
  const before = (await get(`/api/notes/${fp}`, 'admin')).json;
  const adv0 = before.actions.find((a: any) => a.id === 'advance');
  assert.equal(adv0.enabled, false);
  assert.equal(adv0.code, 'NoEvidence');
  const early = await post(`/api/notes/${fp}/advance`, 'admin');
  assert.equal(early.status, 422);
  rejected(early, 'NoEvidence');
  assert.equal(early.json.error.number, 6016);

  // 인수증(가린 사진) → 대조 두 사람
  ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', dataUrl: PNG, sha256: pngSha }), '인수증');
  // 거절(체인 밖 규칙): 원본 허가번호로 다시 만든 허가 지문이 다르면 서명을 보내지 않는다
  const pc = ok(await post(`/api/review/${fp}/permit-check`, 'att1', { permitNo: 'SYN-TEST-9999', vesselId: 'SYN-S-01' }), '지문 맞추기');
  assert.equal(pc.match, false);
  const mis = await post(`/api/notes/${fp}/verify`, 'att1', { review: { ...REVIEW, permitNo: 'SYN-TEST-9999', vesselId: 'SYN-S-01' } });
  assert.equal(mis.status, 409);
  rejected(mis, 'PermitFingerprintMismatch');
  assert.equal(ok(await post(`/api/review/${fp}/permit-check`, 'att1', { permitNo: 'syn-test-0001', vesselId: '합성선 S-01' }), '지문 맞추기 2').match, true);
  const v1 = ok(await post(`/api/notes/${fp}/verify`, 'att1', { review: { ...REVIEW, permitNo: 'SYN-TEST-0001', vesselId: 'SYN-S-01' } }), '대조 1');
  assert.deepEqual(v1.note.docVotes, [1]);
  assert.equal(v1.note.debtor.confirmed, false);
  // 심사 담당 2는 ⑦을 확인하지 않고 서명한다 → 프로그램은 받지만 화면은 매입 보류로 선지급 단추를 막는다
  const v2 = ok(await post(`/api/notes/${fp}/verify`, 'att2', { review: { ...REVIEW, q7: false } }), '대조 2');
  assert.equal(v2.note.evidence, 1);
  assert.equal(v2.note.debtor.confirmed, true);
  const held = (await get(`/api/notes/${fp}`, 'admin')).json;
  assert.equal(held.review.hold.code, 'PurchaseHold');
  assert.equal(held.review.q7Confirmed, 1);
  const hadv = held.actions.find((a: any) => a.id === 'advance');
  assert.equal(hadv.enabled, false);
  assert.equal(hadv.code, 'PurchaseHold');
  korean(hadv.reason);
  // 점검표만 다시 저장(체인 밖) → 보류가 풀린다
  const rc = ok(await post(`/api/review/${fp}/checks`, 'att2', REVIEW), '점검표 저장');
  assert.equal(rc.note.review.hold.held, false);
  assert.equal((await post(`/api/review/${fp}/checks`, 'admin', REVIEW)).status, 403);

  const s0 = (await get('/api/roles')).json.find((r: any) => r.id === 'supplierA').balances.usd.usd;
  const pool0 = (await get('/api/pool')).json;
  const ready = (await get(`/api/notes/${fp}`, 'admin')).json.actions.find((a: any) => a.id === 'advance');
  assert.equal(ready.enabled, true, JSON.stringify(ready));
  const adv = ok(await post(`/api/notes/${fp}/advance`, 'admin'), '선지급');
  assert.equal(adv.note.status, 'advanced');
  assert.equal(adv.note.advance.usd, 7_500); // B등급 85% − 서류 대조 10%p
  assert.equal(adv.note.advanceRateBps, 7_500);
  const s1 = (await get('/api/roles')).json.find((r: any) => r.id === 'supplierA').balances.usd.usd;
  assert.equal(s1 - s0, 7_500);

  // 은행 내역(합성) → 대조 → 반영
  const day = new Date((await chainNow() + 9 * 3600) * 1000).toISOString().slice(0, 10);
  const csv = `paid_on,remitter,amount,memo,ref\n${day},관리회사 M(합성),"10,000",T-0001 선용품 대금,SYN-BANK-0001\n${day},모르는 회사(합성),500,,SYN-BANK-0002\n`;
  const st = ok(await post('/api/bank/statements', 'admin', { csv }), '은행 내역');
  assert.equal(st.lines.length, 2);
  const mine = st.proposals.find((p: any) => p.fp === fp);
  assert.ok(mine, JSON.stringify(st.proposals));
  assert.equal(mine.confidence, 'exact');
  assert.equal(mine.amount.usd, 10_000);
  assert.equal(mine.remitRef, createHash('sha256').update('REF|SYN-BANK-0001').digest('hex'));
  assert.ok(st.proposals.some((p: any) => p.fp === null && p.confidence === 'none'));
  const applied = ok(await post('/api/bank/apply', 'admin', { items: [mine] }), '반영');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].result.ok, true, JSON.stringify(applied[0].result));
  assert.equal(applied[0].result.note.status, 'repaid');
  assert.equal(applied[0].result.note.paidOn, mine.paidOn);
  // 같은 송금을 두 번 반영하지 않는다
  const again = ok(await post('/api/bank/apply', 'admin', { items: [mine] }), '다시 반영');
  assert.equal(again[0].result.error.code, 'AlreadyApplied');

  const pool1 = (await get('/api/pool')).json;
  assert.ok(pool1.poolCash.usd > pool0.poolCash.usd, `풀 현금이 늘어야 한다 ${pool0.poolCash.usd} → ${pool1.poolCash.usd}`);
  const vessel = (await get('/api/vessels/S-01')).json;
  assert.equal(vessel.onTime, 1);
  assert.equal(vessel.score, 540);
  const debtor = (await get(`/api/debtors/${encodeURIComponent('관리회사 M(합성)')}`)).json;
  assert.equal(debtor.onTime, 1);
  assert.equal(debtor.score, 540);
  const detail = (await get(`/api/notes/${fp}`, 'supplierA')).json;
  for (const a of ['register_note', 'attach_receipt', 'verify_document', 'advance', 'repay_note']) assert.ok(detail.timeline.some((t: any) => t.action === a && t.ok), a);
  assert.ok(detail.timeline.some((t: any) => t.action === 'advance' && !t.ok && t.error.code === 'NoEvidence'));
  assert.ok(detail.offchain.files.some((f: any) => f.kind === 'receipt' && f.url));
  assert.equal(detail.offchain.permitFields.vesselName, '합성선 S-01');

  // 양식 7(업체 본인): 허가 건 하나 이상
  const f7 = await get('/api/reports/form7.csv?supplier=supplierA', 'supplierA');
  assert.equal(f7.status, 200);
  assert.match(f7.headers.get('content-disposition') ?? '', /form7/);
  assert.match(f7.text, /순번,적재 허가 일자,적재허가서 신청번호/);
  assert.match(f7.text, /SYN-TEST-0001/);
});

test('거절: 승인 전 투자자의 예치(지분 계좌 동결, 0x11)', async () => {
  const r = await post('/api/pool/deposit', 'investor2', { amountUsd: 1_000 });
  assert.equal(r.status, 422);
  rejected(r, 'AccountFrozen');
});

test('미리보기와 역할 검사', async () => {
  const q = (await get('/api/quote?supplier=supplierA&debtorName=' + encodeURIComponent('관리회사 M(합성)') + '&faceUsd=10000&recipient=owner&vessel=S-01')).json;
  assert.equal(q.source, 'api');
  assert.equal(q.buyable, true, JSON.stringify(q.blockers));
  // 흐름 시험에서 제때 갚은 한 건으로 M 은 540점 B: 85% − 서류 대조 10%p
  assert.equal(q.grade, 'B');
  assert.equal(q.advanceRateBps, 7_500);
  assert.equal(q.advance.usd, 7_500);
  const first = (await get('/api/quote?supplier=supplierB&debtorName=' + encodeURIComponent('용선사 C(합성)') + '&faceUsd=10000&recipient=charterer&vessel=S-02')).json;
  assert.equal(first.buyable, false);
  assert.ok(first.blockers.some((b: any) => b.code === 'FirstDealNotClosed'));
  const bad = await get('/api/notes', 'nobody');
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'UnknownRole');
});

test('거절: 반영 기간 전 남의 연체 표시', async () => {
  const pr = await permit('SYN-TEST-0002', 5_000);
  const now = await chainNow();
  // 만기를 곧 오게 잡는다(최소 만기 7일 = 14초). 선지급은 만기 전에 해야 한다
  const reg = ok(await post('/api/notes', 'supplierA', {
    permitKey: pr.permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 5_000, dueDays: 7, recipient: 'owner', invoiceNo: 'T-0002', deliveryTs: now - 2,
  }), '등록');
  const fp = reg.note.fp;
  ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', sha256: 'ab'.repeat(32) }), '인수증');
  ok(await post(`/api/notes/${fp}/verify`, 'att1', { review: REVIEW }), '대조 1');
  ok(await post(`/api/notes/${fp}/verify`, 'att2', { review: REVIEW }), '대조 2');
  const adv = ok(await post(`/api/notes/${fp}/advance`, 'admin'), '선지급');
  // 금융 없는 한 건(합성선 S-03): 연체로 표시된 뒤 받으면 입금 확인 정족수가 배의 미결 연체를 푼다
  const pr2 = await permit('SYN-TEST-0003', 3_000, 'supplierA', 'S-03');
  const reg2 = ok(await post('/api/notes', 'supplierA', {
    permitKey: pr2.permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 3_000, dueDays: 7, recipient: 'owner', invoiceNo: 'T-0003', deliveryTs: (await chainNow()) - 2,
  }), '등록(금융 없음)');
  const fp2 = reg2.note.fp;
  ok(await post(`/api/notes/${fp2}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', sha256: 'cd'.repeat(32) }), '인수증 2');
  ok(await post(`/api/notes/${fp2}/verify`, 'att1'), '대조 1(2)');
  ok(await post(`/api/notes/${fp2}/verify`, 'att2'), '대조 2(2)');
  const v3before = (await get('/api/vessels/S-03')).json.overdueOpen as number;

  const due = adv.note.dueTs as number;
  const grace = 5 * SPD;
  // 만기 전에는 누구도 연체로 못 한다
  rejected(await post(`/api/notes/${fp}/overdue`, 'public'), 'NotYetDue');
  await waitChain(Math.max(due, reg2.note.dueTs as number) + grace);
  const first = await post(`/api/notes/${fp}/overdue`, 'public');
  if (first.json.ok) {
    // 지금 프로그램: 만기+유예 뒤에는 누구나 연체 원금에 넣는다. 상태는 반영 기간이 끝날 때까지 선지급됨으로 남는다
    assert.equal(first.json.note.status, 'advanced');
    assert.equal(first.json.note.impaired, true);
    const view = (await get(`/api/notes/${fp}`, 'public')).json;
    const mo = view.actions.find((a: any) => a.id === 'markOverdue');
    assert.equal(mo.enabled, false);
    assert.equal(mo.code, 'PostingLagNotOver');
    const second = await post(`/api/notes/${fp}/overdue`, 'public');
    assert.equal(second.status, 422);
    rejected(second, 'PostingLagNotOver');
  } else {
    assert.equal(first.status, 422);
    rejected(first, 'PostingLagNotOver');
  }
  // 운영자(매입 금융회사)는 반영 기간 안에도 연체로 표시한다
  const byAdmin = ok(await post(`/api/notes/${fp}/overdue`, 'admin'), '운영자 연체 표시');
  assert.equal(byAdmin.note.status, 'overdue');
  const pool = (await get('/api/pool')).json;
  assert.ok(pool.impairedPrincipal.usd > 0);

  // 금융 없는 건: 누구나 연체로 표시(증빙 있음) → 업체가 늦게 받았다고 신고 → 심사 두 사람 입금 확인 → 배의 미결 연체가 풀린다
  const od2 = ok(await post(`/api/notes/${fp2}/overdue`, 'public'), '연체 표시(금융 없음)');
  assert.equal(od2.note.status, 'overdue');
  assert.equal((await get('/api/vessels/S-03')).json.overdueOpen, v3before + 1);
  const paid2 = ok(await post(`/api/notes/${fp2}/payment`, 'supplierA'), '수금 신고(늦음)');
  assert.equal(paid2.note.status, 'repaid');
  const a1 = (await get(`/api/notes/${fp2}`, 'att1')).json.actions.find((a: any) => a.id === 'attestPaid');
  assert.equal(a1.enabled, true, JSON.stringify(a1));
  assert.match(a1.label, /미결 연체/);
  ok(await post(`/api/notes/${fp2}/attest-paid`, 'att1'), '입금 확인 1');
  assert.equal((await get('/api/vessels/S-03')).json.overdueOpen, v3before + 1);
  ok(await post(`/api/notes/${fp2}/attest-paid`, 'att2'), '입금 확인 2');
  assert.equal((await get('/api/vessels/S-03')).json.overdueOpen, v3before);
  const after2 = (await get(`/api/notes/${fp2}`, 'att1')).json;
  assert.ok(!after2.actions.some((a: any) => a.id === 'attestPaid'), JSON.stringify(after2.actions));
});

test('역할 분리: 관리자 키(매입 금융회사)와 운영자 자리 0 키는 다르다', async () => {
  const h = (await get('/api/health')).json;
  assert.equal(h.adminMatches, true);
  assert.equal(h.adminNotAttestor, true);
  const roles = (await get('/api/roles')).json;
  const admin = roles.find((r: any) => r.id === 'admin');
  const op = roles.find((r: any) => r.id === 'att0');
  assert.equal(admin.kind, 'admin');
  assert.equal(op.kind, 'operator');
  assert.equal(op.attestorIndex, 0);
  assert.notEqual(admin.pubkey, op.pubkey);
  assert.match(admin.label, /매입 금융회사/);
  assert.match(op.label, /운영자/);
  // 관리자 키로는 입항 서명을 하지 않는다(검증 자리가 아님)
  const s1 = (await get('/api/vessels/S-01')).json;
  const r = await post(`/api/vessels/${s1.key}/calls`, 'admin', { arrival: (await chainNow()) - 100 });
  assert.equal(r.status, 403);
  korean(r.json.error.message);
});

test('보완 요청: 심사 담당 → 업체 회신, 열려 있는 동안 서명 막힘, 지표', async () => {
  const pr = await permit('SYN-TEST-0004', 2_000);
  const reg = ok(await post('/api/notes', 'supplierA', { permitKey: pr.permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 2_000, dueDays: 60, recipient: 'owner', invoiceNo: 'T-0004' }), '등록');
  const fp = reg.note.fp;
  assert.equal(reg.note.review.stage, 'received');
  ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', sha256: 'ef'.repeat(32) }), '인수증');
  assert.equal((await post(`/api/review/${fp}/supplements`, 'att1', { doc: 'receipt', reason: '' })).status, 400);
  const sp = ok(await post(`/api/review/${fp}/supplements`, 'att1', { doc: 'receipt', reason: '인수증 서명란이 흐립니다' }), '보완 요청');
  assert.equal(sp.note.review.openSupplements, 1);
  assert.equal(sp.note.review.stage, 'supplement');
  const sid = sp.note.review.supplements[0].id;
  const blocked = await post(`/api/notes/${fp}/verify`, 'att2', { review: REVIEW });
  assert.equal(blocked.status, 409);
  rejected(blocked, 'SupplementOpen');
  // 다른 업체는 회신하지 못한다
  assert.equal((await post(`/api/review/${fp}/supplements/${sid}/answer`, 'supplierB', { answer: 'x' })).status, 403);
  const ans = ok(await post(`/api/review/${fp}/supplements/${sid}/answer`, 'supplierA', { answer: '선명한 사본으로 다시 붙였습니다' }), '보완 회신');
  assert.equal(ans.note.review.openSupplements, 0);
  assert.equal(ans.note.review.supplements[0].status, 'answered');
  assert.equal((await post(`/api/review/${fp}/supplements/${sid}/answer`, 'supplierA', {})).status, 409);
  ok(await post(`/api/notes/${fp}/verify`, 'att2', { review: REVIEW }), '대조(보완 뒤)');
  const detail = (await get(`/api/notes/${fp}`, 'supplierA')).json;
  for (const a of ['supplement_request', 'supplement_answer', 'review_checks']) assert.ok(detail.timeline.some((t: any) => t.action === a), a);
  const m = (await get('/api/review/metrics', 'admin')).json;
  assert.ok(m.supplements.total >= 1);
  assert.ok(m.supplements.byDoc['인수증'] >= 1);
  assert.equal(typeof m.notes.registered, 'number');
});
