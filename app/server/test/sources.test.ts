// API 시험(공개 원천 대역과 경보, 체인 밖): 실제 검증기로 돈다.
//   PORT-MIS 가져오기: 줄마다 실제/합성, 실제 줄은 체류 시간만, 실제 줄의 배에 합성 줄을 붙이면 RealVesselSynthetic(반대도)
//   대조 후보: 공개 줄 1건이면 match, 창 안 2건이면 many, 선명이 다르면 이유. 서명은 하지 않는다
//   자기 채권 경보(업체 장부), 채무자 단위 경보(매입 금융회사만), 선석 배정 단계 경보(합성 선석 표)
//   실제 줄의 출처: 키가 없으면 파일 갱신, 합성 견본 응답(PORTMIS_FIXTURE, 실제 응답 아님)으로 실시간 경로, 실패하면 파일로 돌아감
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, REPO_ROOT, loadConfig } from '../src/config.ts';
import { BERTH_CAVEAT, BERTH_SCHEDULE_SYNTH, MATCH_NOTE } from '../../shared/sources.ts';
import { ledgerSample } from '../../shared/gate1.ts';

const DATA = join(APP_ROOT, '.data', 'test-sources');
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
function refusedWith(r: Res, status: number, code: string) {
  assert.equal(r.status, status, JSON.stringify(r.json)?.slice(0, 600));
  assert.equal(r.json?.ok, false);
  assert.equal(r.json.error.code, code, JSON.stringify(r.json.error).slice(0, 600));
  assert.match(r.json.error.message, /[가-힣]/);
}
const chainNow = async () => (await get('/api/health')).json.chainTime as number;
async function waitChain(ts: number) {
  for (;;) { if ((await chainNow()) > ts) return; await new Promise((r) => setTimeout(r, 300)); }
}
const kst = (t: number) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const HEAD = 'vessel,callsign,name,flag,arr,dep,berth,agent,origin';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngSha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');

process.env.PORTMIS_POLL_MIN = '0'; // 시험은 손으로 갱신한다
delete process.env.PORTMIS_SERVICE_KEY;

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: SPD, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null, `시연 준비 실패: ${app.ctx.seedError}`);
});
after(async () => { await app?.stop(); });

test('선석 표 파일과 화면 모의의 글이 같다, 경로의 역할 검사', async () => {
  assert.equal(readFileSync(join(REPO_ROOT, 'data', 'portis', 'berth_schedule_synth.csv'), 'utf8'), BERTH_SCHEDULE_SYNTH);
  assert.ok(BERTH_SCHEDULE_SYNTH.includes(BERTH_CAVEAT));
  refusedWith(await post('/api/public-calls/import', 'supplierA', { csv: `${HEAD}\n` }), 403, 'RoleNotAllowed');
  refusedWith(await post('/api/public-calls/import', 'admin', { csv: `${HEAD}\n` }), 403, 'RoleNotAllowed');
  refusedWith(await get('/api/alerts/debtor', 'public'), 403, 'RoleNotAllowed');
  refusedWith(await get('/api/alerts/debtor', 'att0'), 403, 'RoleNotAllowed');
  refusedWith(await get('/api/alerts/berth', 'supplierA'), 403, 'RoleNotAllowed');
  refusedWith(await post('/api/sources/own-alerts', 'admin', {}), 403, 'RoleNotAllowed');
});

test('PORT-MIS 가져오기: 실제 줄은 체류 시간만, 실제 배와 합성 배를 서로 잇지 않는다(RealVesselSynthetic)', async () => {
  const lines = readFileSync(join(REPO_ROOT, 'data', 'portmis', 'calls.csv'), 'utf8').split('\n');
  const real = [lines[0], ...lines.filter((l) => l.startsWith('HOJY,')).slice(0, 2)].join('\n') + '\n';
  // origin 칸이 없는 실제 내려받기 파일은 출처를 정해야 받는다
  const noOrigin = await post('/api/public-calls/import', 'att0', { csv: real });
  assert.equal(noOrigin.status, 400);
  assert.match(noOrigin.json.error.message, /origin/);
  const r = ok(await post('/api/public-calls/import', 'att0', { csv: real, origin: '실제' }), '실제 줄 가져오기');
  assert.deepEqual(r.accepted, { 실제: 2, 합성: 0 });
  const v = (await get('/api/public-calls/imported')).json;
  const reals = v.rows.filter((x: any) => x.origin === '실제');
  assert.equal(reals.length, 2);
  assert.deepEqual(Object.keys(reals[0]).sort(), ['dwellHours', 'hidden', 'id', 'label', 'origin']);
  assert.ok(reals.some((x: any) => x.dwellHours === 21.9), JSON.stringify(reals));
  assert.ok(!/HOJY|D5VP6|GSL|NICOLETTA|2024-|2025-|신항|머스크/.test(JSON.stringify(v)), JSON.stringify(v).slice(0, 400));
  // 실제 기록 한 줄(시연선 V-01)은 그대로 체류 21.9시간만
  const rr = (await get('/api/public/real-record')).json;
  assert.equal(rr.dwellHours, 21.9);
  // 실제 줄로 들어온 배(호출부호 D5VP6)에 합성 줄 → 거절
  refusedWith(await post('/api/public-calls/import', 'att0', { rows: [{ vessel: 'SYN-X', callsign: 'D5VP6', name: '합성 배', arr: '2026-12-01 10:00', origin: '합성' }] }), 409, 'RealVesselSynthetic');
  // 앱의 합성선(S-02, SYN2X)을 실제 줄로 → 거절
  refusedWith(await post('/api/public-calls/import', 'att0', { rows: [{ vessel: 'R-1', callsign: 'SYN2X', name: 'REAL', arr: '2026-12-01 10:00', origin: '실제' }] }), 409, 'RealVesselSynthetic');
  // 섞인 묶음은 받은 줄만 받고 거절한 줄과 이유를 돌려준다
  const mixed = ok(await post('/api/public-calls/import', 'att0', { rows: [
    { vessel: 'SYN-Z', callsign: 'SYNZZ', name: '합성선 Z', arr: '2026-12-01 10:00', origin: '합성' },
    { vessel: 'SYN-Y', callsign: 'D5VP6', name: '합성 배', arr: '2026-12-01 11:00', origin: '합성' },
  ] }), '섞인 묶음');
  assert.deepEqual(mixed.accepted, { 실제: 0, 합성: 1 });
  assert.equal(mixed.refused.length, 1);
  assert.equal(mixed.refused[0].code, 'RealVesselSynthetic');
});

let s02Arrival = 0;
test('대조 후보: 1건 match → 창 안 다른 선명 줄로 many, 선명 불일치는 이유로. 서명은 하지 않는다', async () => {
  const pc = ok(await post('/api/vessels/S-02/public-calls', 'att0', { kind: 'arrival' }), '합성 공개 입항 기록');
  s02Arrival = pc.arrival;
  const find = (m: any) => m.results.find((x: any) => x.label === 'S-02' && x.arrival === pc.arrival);
  const m1 = (await get('/api/public-calls/match', 'att0')).json;
  assert.equal(m1.note, MATCH_NOTE);
  assert.equal(m1.source, 'tools/portcall_match.py');
  const r1 = find(m1);
  assert.equal(r1.result, 'match', JSON.stringify(r1));
  assert.equal(r1.confirmed, false);
  assert.equal(r1.candidates[0].diffHours, 0);
  // 합성 줄 둘: 같은 배 2시간 뒤(합성선에 붙는다), 같은 호출부호인데 선명이 다른 줄(붙지 않는다)
  const imp = ok(await post('/api/public-calls/import', 'att0', { csv: `${HEAD}\n`
    + `SYN-S-02,SYN2X,합성선 S-02,PA,${kst(pc.arrival + 2 * 3600)},,감만 2선석(합성),합성 대리점,합성\n`
    + `SYN-S-02B,SYN2X,OTHER NAME,PA,${kst(pc.arrival + 3600)},,감만 2선석(합성),합성 대리점,합성\n` }), '합성 줄');
  assert.deepEqual(imp.accepted, { 실제: 0, 합성: 2 });
  assert.equal(imp.attached, 1);
  const r2 = find((await get('/api/public-calls/match', 'att0')).json);
  assert.equal(r2.result, 'many', JSON.stringify(r2));
  // 2시간 뒤 줄은 합성선에 붙어 그 배의 다른 기항이 되었다. 이 기항의 후보에서는 뺀다
  assert.equal(r2.candidates.length, 2);
  assert.ok(r2.reasons.includes('같은 배의 다른 기항 줄 1건은 뺌'), JSON.stringify(r2.reasons));
  assert.ok(r2.reasons.includes('선명 불일치'), JSON.stringify(r2.reasons));
  // 서명은 하지 않았다: 그 기항은 체인에 없다
  const v = (await get('/api/vessels/S-02')).json;
  const call = v.calls.find((c: any) => c.arrival === pc.arrival);
  assert.equal(call.onChain, false);
  assert.deepEqual(call.votes, []);
  // 붙은 합성 줄은 공개 입항 기록 줄로 보인다(입항 확인 대기)
  assert.ok(v.calls.some((c: any) => Math.abs(c.arrival - (pc.arrival + 2 * 3600)) < 60 && /가져오기/.test(c.publicRecord?.source)), JSON.stringify(v.calls));
});

test('자기 채권 경보: 업체 장부의 만기 지난 송장 + 그 배 입항 → 송장마다 한 줄', async () => {
  const t = ledgerSample(new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10));
  const r = (await post('/api/sources/own-alerts', 'supplierA', { permits: t.permits, invoices: t.invoices, bank: t.bank, aliases: t.aliases, asof: t.asof, bankCharge: t.bankCharge })).json;
  assert.equal(r.source, 'tools/own_alerts.py');
  assert.match(r.note, /점수에 들어가지 않습니다/);
  const inv = r.alerts.map((a: any) => a.invoice).sort();
  assert.deepEqual(inv, ['INV-7002-1', 'INV-7005-1'], JSON.stringify(r.alerts));
  const s02 = r.alerts.find((a: any) => a.invoice === 'INV-7005-1');
  assert.match(s02.text, /^송장 INV-7005-1 · 관리회사 M\(합성\) · 남은 3,000 · 만기 .* · 합성선 S-02 입항 \d{4}-\d{2}-\d{2}\(합성 기록\)$/);
});

test('채무자 단위 경보(매입 금융회사만)와 선석 배정 단계 경보(합성 선석 표)', async () => {
  const Q = '경보 시험 채무자 Q(합성)';
  const note = async (permitNo: string, vessel: string, dueDays: number) => {
    const pr = ok(await post('/api/permits', 'supplierA', {
      permitNo, bizRegNo: '000-00-00011(합성)', entryNo: `2026-SYN-${permitNo}`, vesselName: `합성선 ${vessel}`, nationality: '라이베리아', totalUsd: 1_000,
      master: { title: '선장', name: `MASTER ${vessel}(합성)`, receivedAt: Math.floor(Date.now() / 1000), stamp: true },
      maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
    }), `허가서 ${permitNo}`);
    const reg = ok(await post('/api/notes', 'supplierA', {
      permitKey: pr.permitKey, line: 1, debtorName: Q, faceUsd: 1_000, dueDays, recipient: 'buyer', invoiceNo: permitNo, deliveryTs: (await chainNow()) - 2,
    }), `등록 ${permitNo}`);
    const fp = reg.note.fp;
    ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: '인수증(합성).png', sha256: createHash('sha256').update(permitNo).digest('hex') }), '인수증');
    ok(await post(`/api/notes/${fp}/verify`, 'att1'), '대조 1');
    ok(await post(`/api/notes/${fp}/verify`, 'att2'), '대조 2');
    return reg.note;
  };
  const n1 = await note('SYN-SRC-Q1', 'S-03', 7);
  await note('SYN-SRC-Q2', 'S-01', 60);
  // 연체 전에는 경보 없음
  const before0 = (await get('/api/alerts/debtor', 'admin')).json;
  assert.ok(!before0.alerts.some((a: any) => a.debtorName === Q));
  await waitChain((n1.dueTs as number) + 5 * SPD + 1);
  ok(await post(`/api/notes/${n1.fp}/overdue`, 'admin'), '연체 표시');
  // Q 가 발주한 다른 배 S-01 의 입항 확정
  const pc = ok(await post('/api/vessels/S-01/public-calls', 'att0', { kind: 'arrival' }), 'S-01 합성 공개 입항 기록');
  ok(await post('/api/vessels/S-01/calls', 'att0', { arrival: pc.arrival }), '입항 서명(자리 0)');
  ok(await post('/api/vessels/S-01/calls', 'att1', { arrival: pc.arrival }), '입항 서명(자리 1)');
  const d = (await get('/api/alerts/debtor', 'admin')).json;
  const a = d.alerts.find((x: any) => x.debtorName === Q);
  assert.ok(a, JSON.stringify(d).slice(0, 800));
  assert.equal(a.vessel.label, 'S-01');
  assert.equal(a.arrival, pc.arrival);
  assert.equal(a.overdueOpen, 1);
  assert.deepEqual(a.overdueVessels.map((v: any) => v.label), ['S-03']);
  assert.match(a.text, /그 채무자가 발주한 다른 배 합성선 S-01의 입항이 확정됐습니다/);
  assert.match(d.note, /대리점이 같다는 것만으로는 잇지 않습니다/);
  const ix = d.index.find((x: any) => x.debtorName === Q);
  assert.deepEqual(ix.vessels.map((v: any) => v.label).sort(), ['S-01', 'S-03']);
  // 선석: 연체가 남은 S-03 은 합성 선석 표에서 30시간 뒤 → 3일 안 경보. S-01 은 연체가 없다
  const b = (await get('/api/alerts/berth?days=3', 'admin')).json;
  assert.equal(b.caveat, BERTH_CAVEAT);
  assert.equal(b.source, 'tools/berth_alert.py');
  const s03 = b.alerts.find((x: any) => x.vessel === 'S-03');
  assert.ok(s03, JSON.stringify(b));
  assert.equal(s03.hours, 30);
  assert.ok(s03.text.endsWith(BERTH_CAVEAT));
  assert.ok(!b.alerts.some((x: any) => x.vessel === 'S-01'));
  assert.equal((await get('/api/alerts/berth', 'att0')).status, 200);
  void s02Arrival;
});

test('실제 줄의 출처: 키 없음 → 파일 갱신, 합성 견본 응답 → 실시간 경로, 실패하면 파일로 돌아감, 출항 시각 채우기', async () => {
  const s0 = (await get('/api/public-calls/source')).json;
  assert.equal(s0.keyConfigured, false);
  assert.equal(s0.port, '부산(020)');
  assert.match(s0.note, /실제 응답은 아직 받아 보지 못했습니다/);
  refusedWith(await post('/api/public-calls/refresh', 'admin'), 403, 'RoleNotAllowed');
  const s1 = ok(await post('/api/public-calls/refresh', 'att0'), '키 없이 갱신');
  assert.equal(s1.mode, '파일 갱신');
  assert.match(s1.lastError, /PORTMIS_SERVICE_KEY/);

  // 합성 견본 응답(실제 응답이 아니다)으로 실시간 경로만 본다: 부산 줄 둘, 정박 중인 배는 출항을 비운다
  process.env.PORTMIS_FIXTURE = join(REPO_ROOT, 'tools', 'samples', 'portmis_live_response_synth.json');
  try {
    const s2 = ok(await post('/api/public-calls/refresh', 'att0'), '견본 응답으로 갱신');
    assert.equal(s2.mode, '실시간');
    assert.equal(s2.fixture, true);
    assert.equal(s2.lastError, null);
    assert.deepEqual(s2.lastCount, { accepted: 2, updated: 0, read: 2 });
    assert.ok(s2.lastUpdated > 0);
    const v = (await get('/api/public-calls/imported')).json;
    assert.ok(v.rows.some((x: any) => x.origin === '실제' && x.dwellHours === 21.9));
    assert.ok(!/SMPL|SAMPLE|견본 선석|견본 대리점/.test(JSON.stringify(v)), '실제 줄의 이름·선석·대리점은 내보내지 않는다');
    const again = ok(await post('/api/public-calls/refresh', 'att0'), '다시 갱신');
    assert.equal(again.lastCount.accepted, 0);
    // 부르기가 실패하면 파일 갱신으로 돌아간다(내려받은 실제 파일)
    process.env.PORTMIS_FIXTURE = join(DATA, 'no-such-response.json');
    const lines = readFileSync(join(REPO_ROOT, 'data', 'portmis', 'calls.csv'), 'utf8').split('\n');
    const pick = lines.filter((l) => l.startsWith('A8JC5,')).slice(0, 1);
    assert.equal(pick.length, 1);
    mkdirSync(DATA, { recursive: true });
    const fb = join(DATA, 'live_fallback.csv');
    // 정박 중이던 때(출항 칸 빔)를 먼저, 다음 파일에서 출항 시각이 들어온다
    const cells = pick[0].split(',');
    const noDep = [...cells]; noDep[10] = '';
    writeFileSync(fb, `${lines[0]}\n${noDep.join(',')}\n`);
    process.env.PORTMIS_FALLBACK_FILE = fb;
    const s3 = ok(await post('/api/public-calls/refresh', 'att0'), '실패 뒤 파일 갱신');
    assert.equal(s3.mode, '파일 갱신');
    assert.equal(s3.lastFrom, '파일 갱신');
    assert.ok(s3.lastError);
    assert.deepEqual(s3.lastCount, { accepted: 1, updated: 0, read: 1 });
    // 같은 파일이면 다시 읽지 않는다. 파일이 바뀌면(출항 시각이 들어옴) 같은 줄의 출항만 채운다
    const unchanged = ok(await post('/api/public-calls/refresh', 'att0'), '같은 파일');
    assert.deepEqual(unchanged.lastCount, s3.lastCount);
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(fb, `${lines[0]}\n${pick[0]}\n`);
    const s4 = ok(await post('/api/public-calls/refresh', 'att0'), '바뀐 파일');
    assert.equal(s4.lastCount.updated, 1);
    const v2 = (await get('/api/public-calls/imported')).json;
    assert.ok(!/A8JC5|CQEF4|CHARLESTON/.test(JSON.stringify(v2)));
  } finally {
    delete process.env.PORTMIS_FIXTURE;
    delete process.env.PORTMIS_FALLBACK_FILE;
  }
});
