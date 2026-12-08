// 체인 밖 기록 시험(/api/records/*): 점수 이력, 감액 종결 업체 동의(없으면 단추가 막힘), 고객확인, 등록 연체정보 조건,
// 배의 당사자와 기항 줄 까닭, 그리고 합성 자료(HJ_SEED_HISTORY=1)에 넣는 S-07 입항 경보(A-108).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';
import { alertSeedFinish, alertSeedStart } from '../src/seedAlert.ts';
import { SYN_AGENTS } from '../../shared/records.ts';

const DATA = join(APP_ROOT, '.data', 'test-records');
let app: App;
let scene: any;

async function api(method: 'GET' | 'POST' | 'DELETE', path: string, role = 'public', body?: unknown) {
  const r = await fetch(app.url + path, {
    method, headers: { 'X-Role': role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: (await r.json()) as any };
}
const action = async (fp: string, id: string, role = 'admin') => ((await api('GET', `/api/notes/${fp}`, role)).json.actions as any[]).find((a) => a.id === id);

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: 2, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null);
  const t0 = Date.now();
  let s = (await api('POST', '/api/demo/scene', 'public', {})).json;
  while (s.phase === 'building') {
    assert.ok(Date.now() - t0 < 120_000, '장면 준비가 120초 안에 끝나지 않았다');
    await new Promise((r) => setTimeout(r, 500));
    s = (await api('GET', '/api/demo/scene')).json;
  }
  assert.equal(s.phase, 'ready', `장면 준비 실패: ${s.error}`);
  scene = s;
});
after(async () => { await app?.stop(); });

test('점수 이력: 배와 채무자에 시작 점수와 연체 뒤 점수가 남는다', async () => {
  const v = (await api('GET', `/api/records/score-history?kind=vessel&key=${scene.vessel.key}`)).json;
  const scores = v.points.map((p: any) => p.score);
  assert.equal(scores[0], 500);
  assert.equal(scores[scores.length - 1], 390);
  assert.equal(v.points[0].label, '시작 점수');
  const dA = (await api('GET', `/api/records/score-history?kind=debtor&key=${scene.notes[0].debtorKey}`)).json;
  assert.equal(dA.points[dA.points.length - 1].score, 350);
  assert.equal((await api('GET', '/api/records/score-history?kind=x&key=1')).status, 400);
});

test('감액 종결: 업체 동의가 없으면 단추가 막히고, 받은 돈이 바뀌면 다시 막힌다', async () => {
  const fp = scene.notes[0].fp;
  // 동의할 받은 돈이 없으면 동의도 못 한다
  const early = await api('POST', `/api/records/consent/${fp}`, 'supplierA', {});
  assert.equal(early.json.error?.code, 'NothingPaid');
  assert.equal((await api('POST', `/api/notes/${fp}/repay`, 'admin', { amountUsd: 1000, ref: 'T-PART-1' })).json.ok, true);
  let a = await action(fp, 'settleShort');
  assert.equal(a.enabled, false);
  assert.equal(a.code, 'ShortConsentMissing');
  assert.equal((await api('GET', `/api/records/consent/${fp}`, 'admin')).json, null);
  assert.equal((await api('POST', `/api/records/consent/${fp}`, 'admin', {})).json.error?.code, 'RoleNotAllowed');
  assert.equal((await api('GET', `/api/records/consent/${fp}`, 'public')).status, 403);
  const given = await api('POST', `/api/records/consent/${fp}`, 'supplierA', { memo: '시험 동의' });
  assert.equal(given.json.ok, true, JSON.stringify(given.json));
  assert.match(given.json.consent.sha256, /^[0-9a-f]{64}$/);
  const seen = (await api('GET', `/api/records/consent/${fp}`, 'admin')).json;
  assert.equal(seen.valid, true);
  assert.equal(seen.repaid.usd, 1000);
  a = await action(fp, 'settleShort');
  assert.equal(a.enabled, true);
  assert.match(a.label, /업체 동의 있음/);
  // 동의 뒤에 돈이 더 들어오면 동의가 낡는다
  assert.equal((await api('POST', `/api/notes/${fp}/repay`, 'admin', { amountUsd: 100, ref: 'T-PART-2' })).json.ok, true);
  a = await action(fp, 'settleShort');
  assert.equal(a.enabled, false);
  assert.match(a.reason, /받은 돈이 바뀌었습니다/);
  assert.equal((await api('GET', `/api/records/consent/${fp}`, 'supplierA')).json.valid, false);
  assert.equal((await api('POST', `/api/records/consent/${fp}`, 'supplierA', {})).json.ok, true);
  assert.equal((await action(fp, 'settleShort')).enabled, true);
  // 시간선에 체인 밖 동의가 남는다
  const n = (await api('GET', `/api/notes/${fp}`, 'admin')).json;
  assert.ok(n.timeline.some((t: any) => /감액 종결 업체 동의/.test(t.label)));
});

test('고객확인: 매입 금융회사만 적고, 다른 역할에는 날짜만', async () => {
  const dk = scene.notes[1].debtorKey;
  assert.equal((await api('POST', `/api/records/kyc/${dk}`, 'supplierA', { material: 'x', sanctions: 'clear' })).json.error?.code, 'RoleNotAllowed');
  assert.equal((await api('POST', `/api/records/kyc/${dk}`, 'admin', { material: '', sanctions: 'clear' })).json.error?.code, 'BadInput');
  const r = await api('POST', `/api/records/kyc/${dk}`, 'admin', { material: '신용조사 보고서(합성)', sanctions: 'clear', checkedOn: '2026-12-01' });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const full = (await api('GET', `/api/records/debtor/${dk}`, 'admin')).json;
  assert.equal(full.kyc.material, '신용조사 보고서(합성)');
  assert.equal(full.kyc.checkedOn, '2026-12-01');
  const lim = (await api('GET', `/api/records/debtor/${dk}`, 'public')).json;
  assert.equal(lim.kyc.limited, true);
  assert.equal(lim.kyc.material, '');
  assert.ok(lim.vessels.some((v: any) => v.key === scene.vessel.key && SYN_AGENTS.includes(v.agent)));
  const all = (await api('GET', '/api/records/kyc', 'admin')).json;
  assert.ok(all.some((k: any) => k.debtorKey === dk));
});

test('등록 연체정보: 만기 뒤 90일 전에는 적을 수 없다', async () => {
  const fp = scene.notes[0].fp;
  const v = (await api('GET', `/api/records/credit/${fp}`, 'supplierA')).json;
  assert.equal(v.eligible, false);
  assert.equal(v.needDays, 90);
  assert.ok(v.reasons.some((x: string) => /90일/.test(x)));
  const r = await api('POST', `/api/records/credit/${fp}`, 'supplierA', { bureau: '조회회사(합성)', notified: true, objectionClosed: true });
  assert.equal(r.json.error?.code, 'NotEligible');
  assert.equal((await api('POST', `/api/records/credit/${fp}`, 'admin', { bureau: 'x', notified: true, objectionClosed: true })).json.error?.code, 'RoleNotAllowed');
});

test('배의 당사자와 기항 줄: 대리점은 채무자와 따로, 줄마다 출처·기준 시각·식별자·까닭', async () => {
  const r = (await api('GET', `/api/records/vessel/${scene.vessel.key}`)).json;
  assert.ok(SYN_AGENTS.includes(r.parties.agent));
  assert.match(r.parties.owner, /합성/);
  const names = r.parties.debtors.map((d: any) => d.name);
  assert.ok(names.includes(scene.notes[0].debtorName) && names.includes(scene.notes[1].debtorName), names.join(','));
  assert.ok(!names.includes(r.parties.agent), '대리점은 계약 채무자 목록에 없다');
  assert.ok(r.calls.length >= 2);
  for (const c of r.calls) {
    assert.ok(c.source && c.idType && c.reason && c.asOf > 0, JSON.stringify(c));
    if (c.matched) assert.match(c.reason, /^맞춤/);
  }
  assert.ok(r.calls.some((c: any) => c.matched));
});

test('다섯 이름(G-044): 기본값, 고치기, 은행 대조의 지급 대리인 확인', async () => {
  const fp = scene.notes[0].fp;
  const p0 = (await api('GET', `/api/records/parties/${fp}`, 'supplierA')).json;
  assert.equal(p0.saved, false);
  assert.equal(p0.names.contractDebtor, scene.notes[0].debtorName);
  assert.equal(p0.names.orderer, scene.notes[0].debtorName);
  assert.match(p0.names.owner, /선주사 .*\(합성\)/);
  assert.equal(p0.payingAgent, false);
  assert.equal((await api('GET', `/api/records/parties/${fp}`, 'public')).status, 403);
  assert.equal((await api('POST', `/api/records/parties/${fp}`, 'att1', { remitter: 'x' })).json.error?.code, 'RoleNotAllowed');
  assert.equal((await api('POST', `/api/records/parties/${fp}`, 'supplierA', { contractDebtor: '' })).json.error?.code, 'BadInput');
  const agent = '송금 대행 X(합성)';
  const saved = await api('POST', `/api/records/parties/${fp}`, 'supplierA', { remitter: agent });
  assert.equal(saved.json.ok, true, JSON.stringify(saved.json));
  assert.equal(saved.json.parties.payingAgent, true);
  assert.equal(saved.json.parties.names.remitter, agent);
  // 계약상 채무자를 다른 회사로 적으면, 발주 회사 이름으로 들어온 입금 줄에 "지급 대리인 확인"이 붙는다
  assert.equal((await api('POST', `/api/records/parties/${fp}`, 'admin', { contractDebtor: '계약 채무자 Y(합성)' })).json.ok, true);
  const n = (await api('GET', `/api/notes/${fp}`, 'admin')).json;
  const left = (n.face.usd - n.repaid.usd).toFixed(2);
  const csv = `paid_on,remitter,amount,memo,ref\n2026-12-01,${scene.notes[0].debtorName},${left},${n.invoiceNo} 대금,T-PAYER-1\n`;
  const st = (await api('POST', '/api/bank/statements', 'admin', { csv })).json;
  const row = st.proposals.find((x: any) => x.fp === fp);
  assert.ok(row, JSON.stringify(st.proposals));
  assert.match(row.label, /지급 대리인 확인/);
});

test('그룹 근거(A-010): 매입 금융회사 쪽만 보고 적는다', async () => {
  const dk = scene.notes[1].debtorKey;
  assert.equal((await api('POST', `/api/records/group-basis/${dk}`, 'supplierA', { material: 'x' })).json.error?.code, 'RoleNotAllowed');
  assert.equal((await api('POST', `/api/records/group-basis/${dk}`, 'att1', { material: '' })).json.error?.code, 'BadInput');
  const r = await api('POST', `/api/records/group-basis/${dk}`, 'att1', { material: '그룹 관계 확인서(합성)', dated: '2026-11-30' });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const d = (await api('GET', `/api/records/debtor/${dk}`, 'admin')).json;
  assert.equal(d.groupBasis.material, '그룹 관계 확인서(합성)');
  assert.equal(d.groupBasis.dated, '2026-11-30');
  assert.equal(d.groupBasis.by, 'att1');
  assert.equal((await api('GET', `/api/records/debtor/${dk}`, 'public')).json.groupBasis, null);
});

test('선장 이름 지우기(G-047): 화면의 허가서 칸에서 이름이 빠지고 체인 키는 남는다', async () => {
  const vk = scene.vessel.key;
  assert.equal((await api('GET', `/api/masters/${vk}`, 'public')).status, 403);
  const m0 = (await api('GET', `/api/masters/${vk}`, 'admin')).json;
  assert.ok(m0.names.length >= 1 && m0.permits >= 1, JSON.stringify(m0));
  assert.equal((await api('DELETE', `/api/masters/${vk}`, 'att1')).status, 403);
  const before = (await api('GET', `/api/vessels/${vk}`)).json;
  const del = await api('DELETE', `/api/masters/${vk}`, 'admin');
  assert.equal(del.json.ok, true, JSON.stringify(del.json));
  assert.deepEqual(del.json.masters.names, []);
  assert.ok(del.json.masters.erasedTs > 0);
  const n = (await api('GET', `/api/notes/${scene.notes[1].fp}`, 'admin')).json;
  assert.equal(n.offchain.permitFields.master.name, '(지움)');
  assert.ok(!JSON.stringify(n).includes(m0.names[0]), '채권 화면 자료에 지운 이름이 없다');
  const after = (await api('GET', `/api/vessels/${vk}`)).json;
  assert.equal(after.key, before.key, '체인 계정은 그대로');
});

test('측정 세 지표: 둘째 달 등록, 보완 요청, 만기까지 대조 끝', async () => {
  assert.equal((await api('GET', '/api/records/measures', 'supplierA')).status, 403);
  const m = (await api('GET', '/api/records/measures', 'admin')).json;
  assert.ok(m.secondMonth.suppliers.length >= 1);
  assert.equal(typeof m.secondMonth.notes, 'number');
  assert.equal(m.supplements.total, m.supplements.open + m.supplements.answered);
  // 장면의 A 줄은 만기가 지났고, 두 대조 서명은 만기 전에 들어갔다
  assert.ok(m.verifiedByDue.due >= 1);
  assert.ok(m.verifiedByDue.verified >= 1 && m.verifiedByDue.verified <= m.verifiedByDue.due);
  assert.match(m.method, /합성/);
});

test('서류 열람(B-038): 역할마다 처음 연 시각 한 번', async () => {
  const fp = scene.notes[1].fp;
  const r1 = (await api('POST', `/api/records/views/${fp}`, 'att1', {})).json;
  assert.equal(r1.ok, true);
  const t1 = r1.views.find((v: any) => v.role === 'att1').ts;
  await api('POST', `/api/records/views/${fp}`, 'att1', {});
  await api('POST', `/api/records/views/${fp}`, 'supplierA', {});
  const v = (await api('GET', `/api/records/views/${fp}`, 'admin')).json;
  assert.equal(v.filter((x: any) => x.role === 'att1').length, 1);
  assert.equal(v.find((x: any) => x.role === 'att1').ts, t1);
  assert.ok(!v.some((x: any) => x.role === 'supplierA'), '업체가 연 것은 심사 열람이 아니다');
  assert.equal((await api('GET', `/api/records/views/${fp}`, 'public')).status, 403);
});

test('⑥ 사업자등록번호 ↔ 회원 등록 해시(A-023)', async () => {
  const fp = scene.notes[1].fp;
  const b = (await api('GET', `/api/records/biz-check/${fp}`, 'att1')).json;
  assert.equal(b.written, '000-00-00011(합성)');
  assert.match(b.memberHash, /^[0-9a-f]{64}$/);
  assert.equal(b.match, true, JSON.stringify(b));
  assert.equal((await api('GET', `/api/records/biz-check/${fp}`, 'public')).status, 403);
});

test('채무자 여섯 경우(A-104): 매입 금융회사 쪽만 나누고 본다', async () => {
  const dk = scene.notes[0].debtorKey;
  assert.equal((await api('POST', `/api/records/debtor-case/${dk}`, 'supplierA', { kase: 2, basis: 'x' })).json.error?.code, 'RoleNotAllowed');
  assert.equal((await api('POST', `/api/records/debtor-case/${dk}`, 'att1', { kase: 7, basis: 'x' })).json.error?.code, 'BadInput');
  assert.equal((await api('POST', `/api/records/debtor-case/${dk}`, 'att1', { kase: 2, basis: '' })).json.error?.code, 'BadInput');
  const r = await api('POST', `/api/records/debtor-case/${dk}`, 'att1', { kase: 2, basis: '발주서의 대리점 명의 약정(합성)' });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const all = (await api('GET', '/api/records/debtor-cases', 'admin')).json;
  assert.deepEqual(all.map((c: any) => [c.debtorKey, c.kase]), [[dk, 2]]);
  assert.equal((await api('GET', `/api/records/debtor/${dk}`, 'admin')).json.debtorCase.kase, 2);
  assert.equal((await api('GET', `/api/records/debtor/${dk}`, 'public')).json.debtorCase, null);
  assert.equal((await api('GET', '/api/records/debtor-cases', 'public')).status, 403);
});

test('수납 계좌 조회 동의(A-047): 업체는 자기 것, 관리자는 동의서를 보고 적는다', async () => {
  assert.deepEqual((await api('GET', '/api/records/account-consent', 'admin')).json, []);
  assert.equal((await api('POST', '/api/records/account-consent', 'supplierA', { scope: '' })).json.error?.code, 'BadInput');
  const a = await api('POST', '/api/records/account-consent', 'supplierA', { dated: '2026-12-01', scope: '수납 계좌 1개, 관문 2 매입 건의 입금 내역(합성)' });
  assert.equal(a.json.ok, true, JSON.stringify(a.json));
  assert.equal((await api('POST', '/api/records/account-consent', 'att1', { scope: 'x', supplier: 'supplierB' })).status, 403);
  assert.equal((await api('POST', '/api/records/account-consent', 'admin', { scope: '동의서 사본(합성)', supplier: 'supplierB' })).json.ok, true);
  const all = (await api('GET', '/api/records/account-consent', 'admin')).json;
  assert.equal(all.length, 2);
  const mine = (await api('GET', '/api/records/account-consent', 'supplierB')).json;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].scope, '동의서 사본(합성)');
  assert.equal(mine[0].by, 'admin');
  assert.equal((await api('GET', '/api/records/account-consent', 'public')).status, 403);
});

test('송장 판본 장부(A-059): 취소 뒤 같은 송장번호로 다시 올리면 두 판본이 엮인다', async () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const sha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');
  const pr = await api('POST', '/api/permits', 'supplierA', {
    permitNo: 'SYN-REV-0001', bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-REV', vesselName: '합성선 S-01', nationality: '라이베리아', totalUsd: 4_000,
    master: { title: '선장', name: 'MASTER S-01(합성)', receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: sha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  });
  assert.equal(pr.json.ok, true, JSON.stringify(pr.json));
  const reg = async (line: number) => {
    const r = await api('POST', '/api/notes', 'supplierA', { permitKey: pr.json.permitKey, line, debtorName: '관리회사 M(합성)', faceUsd: 1_000, dueDays: 60, recipient: 'owner', invoiceNo: 'T-REV-1' });
    assert.equal(r.json.ok, true, JSON.stringify(r.json));
    return r.json.note.fp as string;
  };
  const v1 = await reg(1);
  assert.equal((await api('POST', `/api/notes/${v1}/files`, 'supplierA', { kind: 'invoice', name: '송장 1판(합성).pdf', sha256: '11'.repeat(32) })).json.ok, true);
  const c = await api('POST', `/api/notes/${v1}/cancel`, 'admin');
  assert.equal(c.json.ok, true, JSON.stringify(c.json));
  const v2 = await reg(2);
  assert.equal((await api('POST', `/api/notes/${v2}/files`, 'supplierA', { kind: 'invoice', name: '송장 2판(합성).pdf', sha256: '22'.repeat(32) })).json.ok, true);
  const out = (await api('GET', `/api/records/invoice-versions/${v2}`, 'att1')).json;
  assert.equal(out.invoiceNo, 'T-REV-1');
  assert.deepEqual(out.versions.map((v: any) => [v.fp, v.reason, v.closedWhy, v.current]), [
    [v1, '첫 등록', '선지급 전 취소', false],
    [v2, '재등록(앞 판본 선지급 전 취소 뒤)', null, true],
  ]);
  assert.equal(out.versions[1].prevSha, '11'.repeat(32));
  assert.equal(out.versions[1].invoiceSha, '22'.repeat(32));
  assert.equal((await api('GET', `/api/records/invoice-versions/${v2}`, 'supplierB')).status, 403);
});

test('합성 자료의 입항 경보(A-108): S-07 재입항이 ArrivalAlert 를 남긴다', async () => {
  const log = (m: string) => { if (process.env.HJ_TEST_LOG) console.log(`[경보 시드] ${m}`); };
  await alertSeedStart(app.ctx, log);
  await alertSeedFinish(app.ctx, log);
  const v = (await api('GET', '/api/vessels/S-07')).json;
  const alerts = (await api('GET', `/api/alerts/arrival?vessel=${v.key}`)).json;
  assert.ok(alerts.length >= 1, '경보 한 건');
  assert.ok(alerts[0].overdueOpen >= 1);
  const calls = (await api('GET', `/api/records/vessel/${v.key}`)).json.calls;
  assert.ok(calls.some((c: any) => c.matched));
});
