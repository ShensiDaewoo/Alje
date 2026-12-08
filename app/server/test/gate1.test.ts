// 관문 1 업체 도구 시험(검증기 없이): 장부 대조(tools/reconcile.py), 장부 → 양식 7(tools/form7.py), 합성 명단 제재 대조(tools/screen.py),
// 시연 측정(등록 시간·첫 완성 출력·내려받기). 체인이 필요 없는 일만 Ctx 의 저장소로 돈다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { APP_ROOT, loadConfig } from '../src/config.ts';
import { Ctx, HttpError } from '../src/ctx.ts';
import { Gate1 } from '../src/gate1.ts';
import { ledgerSample, syntheticImo } from '../../shared/gate1.ts';

const DATA = join(APP_ROOT, '.data', `test-gate1-${process.env.HJ_PORT_BASE ?? 'x'}`);
let ctx: Ctx;
let g: Gate1;

before(() => {
  rmSync(DATA, { recursive: true, force: true });
  ctx = new Ctx(loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0 }));
  ctx.store.setMeta('genesis', 'gate1-test');
  ctx.store.upsertVessel({ key: 'a'.repeat(64), label: 'S-05', name: '합성선 S-05', synthetic_id: 'SYN-S-05', flag: '그 밖', flag_tier: 2, vessel_type: '', group_key: null, sanction: 1, arrivals: '[]', call_sign: 'SYN5X' });
  ctx.store.upsertVessel({ key: 'b'.repeat(64), label: 'S-08', name: '합성선 S-08', synthetic_id: 'SYN-S-08', flag: '라이베리아', flag_tier: 1, vessel_type: '', group_key: null, sanction: 0, arrivals: '[]', call_sign: 'SYN8X' });
  g = new Gate1(ctx);
});
after(() => { ctx.store.close(); rmSync(DATA, { recursive: true, force: true }); });

const status = (f: () => unknown) => { try { f(); return 200; } catch (e) { if (e instanceof HttpError) return e.status; throw e; } };

test('장부 대조: 합성 표본 → 입금됨 2 · 늦게 입금 1 · 만기 지남 2 · 입금 대기 1', () => {
  const s = ledgerSample('2026-12-07');
  const r = g.reconcile('supplierA', s);
  assert.equal(r.source, 'tools/reconcile.py');
  assert.deepEqual(r.counts, { paid: 2, paidLate: 1, partial: 0, unpaid: 1, overdue: 2 });
  const by = Object.fromEntries(r.rows.map((x) => [x.invoiceNo, x]));
  assert.equal(by['INV-7001-1'].state, 'paid');
  assert.equal(by['INV-7001-2'].state, 'paidLate', '별칭 송금이 만기 뒤에 들어왔다');
  assert.ok(by['INV-7001-2'].paid[0].byAlias);
  assert.equal(by['INV-7003-1'].state, 'paid');
  assert.ok(by['INV-7003-1'].paid[0].byAmount, '송장번호 없이 금액으로 맞춤');
  assert.equal(by['INV-7003-1'].charge, '5', '은행 수수료 차감 추정');
  assert.equal(by['INV-7004-1'].state, 'unpaid');
  assert.equal(by['INV-7002-1'].state, 'overdue');
  assert.deepEqual(r.bundle, ['INV-7002-1']);
  assert.deepEqual(r.hold, ['INV-7005-1'], '이름이 다른 송금인의 적요가 그 송장을 가리킨다');
  assert.equal(r.unmatched.length, 1);
  assert.match(r.markdown, /청구 증빙 묶음/);
  assert.match(r.csv, /^invoice_no,permit_no/);
  assert.doesNotMatch(r.markdown + r.note, /시간을 줄|절감|자동 대조|자동 일치|검증 완료/);
});

test('장부 대조는 업체만, 잘못된 CSV 는 400', () => {
  assert.equal(status(() => g.reconcile('admin', ledgerSample('2026-12-07'))), 403);
  assert.equal(status(() => g.reconcile('supplierB', { permits: '', invoices: 'invoice_no,amount\nX,1\n', bank: '' })), 400);
  assert.equal(status(() => g.reconcile('supplierB', { ...ledgerSample('2026-12-07'), bank: 'paid_on,remitter,amount,memo\n2026-13-40,A,1,x\n' })), 400);
});

test('장부 → 양식 7: 허가 번호마다 한 행, 장부의 원화 칸과 원본 위치', () => {
  const f = g.ledgerForm7('supplierA', ledgerSample('2026-12-07'));
  assert.equal(f.kept.length, 5);
  assert.equal(f.krwFrom, 'ledger');
  const p1 = f.kept.find((k) => k.no === 'SYN-2026-030C7001-01')!;
  assert.equal(p1.usd, 8000);
  assert.equal(p1.krw, 11_200_000);
  assert.match(p1.src, /SYN-7001\.pdf/);
  assert.match(f.csv, /^﻿순번,적재 허가 일자/);
  assert.match(f.csv, /부산항만공사의 확인, 인증이 아니다/);
  assert.doesNotMatch(f.csv, /세관에 내는|세관 제출/);
});

test('제재 대조: 합성 명단 해시와 결과(tools/screen.py)', () => {
  const a = g.screen({ imo: 'IMO 9321483' });
  assert.match(a.listHash, /^[0-9a-f]{64}$/);
  assert.equal(a.result?.listed, true);
  assert.equal(a.result?.shadow_fleet, true);
  const b = g.screen({ vessel: '합성선 S-05' });
  assert.equal(b.listHash, a.listHash, '같은 명단이면 같은 해시');
  assert.equal(b.query.syntheticImo, true);
  assert.equal(b.result?.listed, true, '제재 표시가 있는 합성선은 합성 명단에 있다');
  const c = g.screen({ vessel: 'S-08' });
  assert.equal(c.result?.listed, false);
  assert.equal(status(() => g.screen({ vessel: '없는 배' })), 404);
  assert.equal(status(() => g.screen({ imo: '123' })), 400);
});

test('합성 IMO 는 검사 숫자가 틀려 실제 IMO 가 될 수 없다', () => {
  for (const l of ['S-01', 'S-05', 'S-08', 'S-99']) {
    const s = String(syntheticImo(l)).padStart(7, '0');
    const check = [...s.slice(0, 6)].reduce((a, ch, i) => a + Number(ch) * (7 - i), 0) % 10;
    assert.notEqual(Number(s[6]), check, l);
  }
});

test('시연 측정: 등록 시간·첫 완성 출력(같은 줄은 한 번)·내려받기', () => {
  const sup = ctx.pubkey('supplierA').toBase58();
  const fp = 'c'.repeat(64);
  ctx.store.upsertNote({ fp, permit_key: 'd'.repeat(64), line: 1, supplier: sup, debtor_name: null, debtor_key: null, recipient: 'buyer', invoice_no: null, arrival: 0, created_ts: 0 });
  g.recordRegistration('supplierA', { ms: 61_000, lines: 2, fps: [fp, 'e'.repeat(64)], pastedFields: 7, typedFields: 1, synthetic: false });
  const m = g.recordRegistration('supplierA', { ms: 30_000, lines: 1, fps: [fp], pastedFields: 0, typedFields: 9, synthetic: true });
  assert.equal(m.registrations, 2);
  assert.equal(m.outputs, 1, '남의 지문·같은 줄 다시 보내기는 세지 않는다');
  assert.equal(m.medianMs, 45_500);
  assert.equal(m.lastMs, 30_000);
  assert.equal(m.pastedRuns, 1);
  assert.equal(m.byMonth.length, 1);
  assert.equal(m.secondMonthOutputs, null, '둘째 달이 아직 오지 않았다');
  g.recordOutput('supplierA', 'form7');
  assert.equal(g.supplierMetrics('supplierA').downloads, 1);
  assert.equal(status(() => g.supplierMetrics('supplierB', 'supplierA')), 403);
  assert.equal(g.supplierMetrics('admin', 'supplierA').outputs, 1);
  const s = g.summary('admin');
  assert.equal(s.total.registrations, 2);
  assert.match(s.note, /시연 측정/);
  assert.equal(status(() => g.summary('supplierA')), 403);
  // 원장이 새로 시작되면 지난 측정은 세지 않는다
  ctx.store.setMeta('genesis', 'gate1-test-2');
  assert.equal(g.supplierMetrics('supplierA').registrations, 0);
});
