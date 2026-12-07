// API 시험(공개·투자자 화면과 공용 등록부 시연): 실제 검증기로 돈다.
//   공용 등록부: 합성 금융회사 1이 잡은 지문을 2가 잡으면 거절(AlreadyClaimed), 목록에 없는 키는 NotFinancier, 남이 놓기는 NotClaimant
//   값 0인 지분 정리: 값이 남아 있으면 BadStatus(화면 예측과 프로그램 둘 다)
//   입항 경보: 연체가 남은 배의 입항이 확정되면 ArrivalAlert 이벤트, 출항 서명(attest_departure)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';

const DATA = join(APP_ROOT, '.data', 'test-s3');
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
  assert.equal(r.json.error.code, code, JSON.stringify(r.json.error).slice(0, 600));
  assert.match(r.json.error.message, /[가-힣]/);
}
const chainNow = async () => (await get('/api/health')).json.chainTime as number;
async function waitChain(ts: number) {
  for (;;) { if ((await chainNow()) > ts) return; await new Promise((r) => setTimeout(r, 300)); }
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngSha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: SPD, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null, `시연 준비 실패: ${app.ctx.seedError}`);
});
after(async () => { await app?.stop(); });

test('공용 등록부(설계 시연): 먼저 잡은 쪽만, 목록에 없는 키는 거절', async () => {
  const v = (await get('/api/registry')).json;
  assert.equal(v.loaded, true, v.note);
  assert.deepEqual(v.actors.map((a: any) => [a.id, a.listed]), [['fin1', true], ['fin2', true], ['outsider', false]]);
  const fp = v.candidates[0]?.fingerprint ?? randomBytes(32).toString('hex');
  ok(await post('/api/registry/claim', 'public', { actor: 'fin1', fingerprint: fp }), '금융회사 1 잡기');
  const dup = await post('/api/registry/claim', 'public', { actor: 'fin2', fingerprint: fp });
  assert.equal(dup.status, 422);
  rejected(dup, 'AlreadyClaimed');
  const out = await post('/api/registry/claim', 'public', { actor: 'outsider', fingerprint: randomBytes(32).toString('hex') });
  assert.equal(out.status, 422);
  rejected(out, 'NotFinancier');
  rejected(await post('/api/registry/release', 'public', { actor: 'fin2', fingerprint: fp }), 'NotClaimant');
  const after1 = (await get('/api/registry')).json;
  const c = after1.claims.find((x: any) => x.fingerprint === fp);
  assert.ok(c, JSON.stringify(after1.claims));
  assert.equal(c.financierLabel, '합성 매입 금융회사 1');
  ok(await post('/api/registry/release', 'public', { actor: 'fin1', fingerprint: fp }), '금융회사 1 놓기');
  ok(await post('/api/registry/claim', 'public', { actor: 'fin2', fingerprint: fp }), '놓은 뒤 금융회사 2 잡기');
});

test('값 0인 지분 정리: 값이 남아 있으면 BadStatus', async () => {
  const x = (await get('/api/pool/extra')).json;
  assert.ok(Number(x.junior.juniorCash.usd) > 0);
  assert.equal(x.junior.deposited.usd, 600_000);
  assert.match(x.junior.method, /junior_deposit/);
  assert.ok(x.caps.groupCapBps > 0);
  const jr = x.writeDown.rows.find((r: any) => r.kind === 'junior');
  assert.equal(jr.enabled, false);
  assert.equal(jr.code, 'BadStatus');
  const r1 = await post('/api/pool/write-down', 'public', { kind: 'junior', owner: 'junior' });
  assert.equal(r1.status, 422);
  rejected(r1, 'BadStatus');
  const sr = x.writeDown.rows.find((r: any) => r.kind === 'senior' && r.label && Number(r.shares) > 0);
  assert.equal(sr.enabled, false);
  assert.equal(sr.code, 'BadStatus');
  rejected(await post('/api/pool/write-down', 'public', { kind: 'senior', owner: 'investor' }), 'BadStatus');
  // 프로그램은 값(순자산)을 먼저 본다. 지분이 없는 투자자도 순자산이 남아 있으면 BadStatus
  const empty = x.writeDown.rows.find((r: any) => r.kind === 'senior' && Number(r.shares) === 0);
  assert.equal(empty.code, 'BadStatus');
  rejected(await post('/api/pool/write-down', 'public', { kind: 'senior', owner: 'investor2' }), 'BadStatus');
});

test('입항 경보: 연체가 남은 배의 입항 확정 → ArrivalAlert, 그리고 출항 서명', async () => {
  const permitNo = 'SYN-S3-0001';
  const pr = ok(await post('/api/permits', 'supplierA', {
    permitNo, bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-S3', vesselName: '합성선 S-03', nationality: '라이베리아', totalUsd: 2_000,
    master: { title: '선장', name: 'MASTER S-03(합성)', receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  }), '허가서');
  const reg = ok(await post('/api/notes', 'supplierA', {
    permitKey: pr.permitKey, line: 1, debtorName: '관리회사 M(합성)', faceUsd: 2_000, dueDays: 7, recipient: 'owner', invoiceNo: 'S3-1', deliveryTs: (await chainNow()) - 2,
  }), '등록');
  const fp = reg.note.fp;
  ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', sha256: '12'.repeat(32) }), '인수증');
  ok(await post(`/api/notes/${fp}/verify`, 'att1'), '대조 1');
  ok(await post(`/api/notes/${fp}/verify`, 'att2'), '대조 2');
  // 역할 검사: 출항 서명은 운영자·심사 담당만
  assert.equal((await post('/api/vessels/S-03/departure', 'investor', { arrival: 1 })).status, 403);
  assert.equal((await post('/api/vessels/S-03/public-calls', 'att1', { kind: 'arrival' })).status, 403);

  await waitChain((reg.note.dueTs as number) + 5 * SPD);
  ok(await post(`/api/notes/${fp}/overdue`, 'public'), '연체 표시');
  const before = (await get('/api/vessels/S-03')).json;
  assert.ok(before.overdueOpen >= 1);

  const pc = ok(await post('/api/vessels/S-03/public-calls', 'admin', { kind: 'arrival' }), '합성 공개 입항 기록');
  ok(await post('/api/vessels/S-03/calls', 'admin', { arrival: pc.arrival }), '입항 서명(자리 0)');
  ok(await post('/api/vessels/S-03/calls', 'att1', { arrival: pc.arrival }), '입항 서명(자리 1)');
  const v = (await get('/api/vessels/S-03')).json;
  const call = v.calls.find((c: any) => c.arrival === pc.arrival);
  assert.ok(call.confirmed, JSON.stringify(call));
  assert.equal(call.overdueAtArrival, before.overdueOpen);
  assert.equal(typeof call.outstandingAtArrival.usd, 'number'); // 선지급 없는 건이라 나가 있는 원금은 0일 수 있다
  const alerts = (await get('/api/alerts/arrival?vessel=S-03')).json;
  const a = alerts.find((x: any) => x.arrival === pc.arrival);
  assert.ok(a, JSON.stringify(alerts));
  assert.equal(a.source, 'event');
  assert.equal(a.overdueOpen, before.overdueOpen);
  assert.match(a.tx, /^[1-9A-HJ-NP-Za-km-z]{60,}$/);

  // 출항: 공개 기록에 출항 시각이 없으면 서명할 수 없다 → 합성 출항 시각을 넣고 두 자리가 서명
  rejected(await post('/api/vessels/S-03/departure', 'admin', { arrival: pc.arrival }), 'NoPublicDeparture');
  const dep = ok(await post('/api/vessels/S-03/public-calls', 'admin', { kind: 'departure', arrival: pc.arrival }), '합성 출항 시각');
  assert.ok(dep.departure >= pc.arrival);
  ok(await post('/api/vessels/S-03/departure', 'admin', { arrival: pc.arrival }), '출항 서명(자리 0)');
  ok(await post('/api/vessels/S-03/departure', 'att2', { arrival: pc.arrival }), '출항 서명(자리 2)');
  const v2 = (await get('/api/vessels/S-03')).json.calls.find((c: any) => c.arrival === pc.arrival);
  assert.equal(v2.departure, dep.departure);
  assert.equal(v2.departureConfirmed, true, JSON.stringify(v2));
});

test('공개 조회: 실제 기록 한 줄은 체류 시간만, 채무자 화면은 그룹 한도 설정값', async () => {
  const rr = (await get('/api/public/real-record')).json;
  assert.ok(rr.dwellHours > 0 && rr.dwellHours < 200, JSON.stringify(rr));
  assert.ok(!/HOJY|20\d\d-/.test(JSON.stringify(rr)), JSON.stringify(rr));
  const ds = (await get('/api/debtors')).json;
  assert.ok(Array.isArray(ds) && ds.length > 0);
  assert.ok('noHistory' in ds[0] && Array.isArray(ds[0].vessels));
});
