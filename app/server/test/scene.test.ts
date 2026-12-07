// 시연 장면 시험: POST /api/demo/scene 으로 합성선 S-08 장면을 세우고, 실행 기록 장면 8·9와 같은 숫자인지 본다.
//   선지급 3,360 / 2,240(70%, 1.2%) · 셋째 줄 PermitOverAllocated · B 540점 · A 연체 350점 · 배 390점
//   다음 송장 A 65%·1.8%, B 70%·1.2%, 발주 회사 칸 비움은 DebtorNotConfirmed
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';

const DATA = join(APP_ROOT, '.data', 'test-scene');
let app: App;

async function api(method: 'GET' | 'POST', path: string, role = 'public', body?: unknown) {
  const r = await fetch(app.url + path, {
    method, headers: { 'X-Role': role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: (await r.json()) as any };
}

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: 2, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null);
});
after(async () => { await app?.stop(); });

test('시연 장면: 준비하고 발표 숫자를 확인', async () => {
  const none = (await api('GET', '/api/demo/scene')).json;
  assert.equal(none.phase, 'none');
  assert.equal(none.realCall.dwellHours, 21.9);
  const t0 = Date.now();
  const started = await api('POST', '/api/demo/scene', 'public', {});
  assert.equal(started.status, 200);
  assert.equal(started.json.phase, 'building');
  let s = started.json;
  while (s.phase === 'building') {
    assert.ok(Date.now() - t0 < 120_000, '장면 준비가 120초 안에 끝나지 않았다');
    await new Promise((r) => setTimeout(r, 500));
    s = (await api('GET', '/api/demo/scene')).json;
  }
  assert.equal(s.phase, 'ready', `장면 준비 실패: ${s.error}`);
  assert.ok(s.steps.every((x: any) => x.done));

  const [a, b] = s.notes;
  const nA = (await api('GET', `/api/notes/${a.fp}`)).json;
  const nB = (await api('GET', `/api/notes/${b.fp}`)).json;
  assert.equal(`${nA.advance.usd} ${nA.advanceRateBps} ${nA.feeBps}`, '3360 7000 120');
  assert.equal(`${nB.advance.usd} ${nB.advanceRateBps} ${nB.feeBps}`, '2240 7000 120');
  assert.equal(nA.status, 'overdue');
  assert.equal(nB.status, 'repaid');
  assert.ok(nA.timeline.some((t: any) => !t.ok && t.error?.code === 'PermitOverAllocated'), '줄 1 시간선에 셋째 줄 거절');
  assert.ok(nB.timeline.some((t: any) => !t.ok && t.error?.code === 'AlreadyInUse'), '줄 2 시간선에 같은 줄 다시 올리기 거절');

  const dA = (await api('GET', `/api/debtors/${a.debtorKey}`)).json;
  const dB = (await api('GET', `/api/debtors/${b.debtorKey}`)).json;
  const v = (await api('GET', `/api/vessels/${s.vessel.key}`)).json;
  assert.equal(`${dA.score} ${dA.overdueOpen}`, '350 1');
  assert.equal(`${dB.score} ${dB.onTime}`, '540 1');
  assert.equal(`${v.score} ${v.overdueOpen}`, '390 1');

  const q = async (name: string) => (await api('GET', `/api/quote?${new URLSearchParams({ faceUsd: '3000', recipient: 'buyer', vessel: 'S-08', supplier: 'supplierA', debtorName: name })}`)).json;
  const qA = await q(a.debtorName);
  const qB = await q(b.debtorName);
  const qU = await q('');
  assert.equal(`${qA.grade} ${qA.advanceRateBps} ${qA.feeBps} ${qA.buyable}`, 'C 6500 180 true');
  assert.equal(`${qB.grade} ${qB.advanceRateBps} ${qB.feeBps} ${qB.buyable}`, 'B 7000 120 true');
  assert.ok(qU.blockers.some((x: any) => x.code === 'DebtorNotConfirmed'));

  // 다시 불러도 장면을 두 번 세우지 않는다
  assert.equal((await api('POST', '/api/demo/scene', 'public', {})).json.phase, 'ready');
});
