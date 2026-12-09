// 체인 밖 묶음과 장부(S2) 시험: 실제 검증기를 띄우고 HTTP 로 돈다.
//   같은 허가 건의 두 줄(같은 채무자)을 선지급한 뒤
//   G-034 외상 장부 · G-036 영세율 목록/묶음 · G-037 연체 묶음 · G-038 일곱 질문 묶음 · G-050 당사자 기록 내보내기(tools/export_party.py 로 다시 셈)
//   G-051 양도 통지서(달 × 공급업체–채무자 쌍) · G-035 입금 미배분(합이 같을 때만 반영, 같은 송금 참조는 한 번)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { APP_ROOT, loadConfig } from '../src/config.ts';
import { NOTICE_AFTER_NOTE, NOTICE_SECOND_PATH, OVERDUE_NOTE, QUORUM_NOTE, RECEIVABLES_NOTE, holdLabel } from '../../shared/bundles.ts';

const DATA = join(APP_ROOT, '.data', `test-bundles-${process.env.HJ_PORT_BASE ?? 'x'}`);
const SPD = 2;
let app: App;

type Res = { status: number; json: any; text: string; headers: Headers; buf: Buffer };
async function api(method: 'GET' | 'POST', path: string, role = 'public', body?: unknown): Promise<Res> {
  const r = await fetch(app.url + path, {
    method, headers: { 'X-Role': role, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const buf = Buffer.from(await r.arrayBuffer());
  const text = buf.toString('utf8');
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* 파일 */ }
  return { status: r.status, json, text, headers: r.headers, buf };
}
const get = (p: string, role?: string) => api('GET', p, role);
const post = (p: string, role: string, body: unknown = {}) => api('POST', p, role, body);
function ok(r: Res, what: string) {
  assert.ok(r.status === 200 && r.json?.ok !== false, `${what} 실패: ${r.status} ${JSON.stringify(r.json?.error ?? r.json)?.slice(0, 800)}`);
  return r.json;
}
function refused(r: Res, status: number, code: string) {
  assert.equal(r.status, status, `${code}: ${r.status} ${r.text.slice(0, 400)}`);
  assert.equal(r.json?.error?.code, code);
  assert.match(r.json.error.message, /[가-힣]/);
}
const REVIEW = { q2: true, q3: true, q5: true, q7: true, ext: true };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngSha = createHash('sha256').update(Buffer.from(PNG.split(',')[1], 'base64')).digest('hex');
const DEBTOR = '관리회사 M(합성)';
const fps: string[] = [];

before(async () => {
  rmSync(DATA, { recursive: true, force: true });
  const cfg = loadConfig({ profile: 'test', dataDir: DATA, httpPort: 0, secondsPerDay: SPD, seedHistory: false });
  app = createApp(cfg, { log: (m) => { if (process.env.HJ_TEST_LOG) console.log(`[시험] ${m}`); } });
  await app.start();
  await app.ready;
  assert.equal(app.ctx.seedError, null, `시연 준비 실패: ${app.ctx.seedError}`);

  // 허가 한 건, 두 줄(같은 채무자) → 인수증 → 대조 두 사람 → 선지급
  const pr = ok(await post('/api/permits', 'supplierA', {
    permitNo: 'SYN-BND-0001', bizRegNo: '000-00-00011(합성)', entryNo: '2026-SYN-BND', vesselName: '합성선 S-01', nationality: '라이베리아', totalUsd: 10_000,
    master: { title: '선장', name: 'MASTER S-01(합성)', receivedAt: Math.floor(Date.now() / 1000), stamp: true },
    maskedImage: { dataUrl: PNG, sha256: pngSha, width: 1, height: 1, bytes: 70 }, maskConfirmed: true,
  }), '허가서');
  for (const [line, face] of [[1, 4_000], [2, 6_000]] as const) {
    const reg = ok(await post('/api/notes', 'supplierA', { permitKey: pr.permitKey, line, debtorName: DEBTOR, faceUsd: face, dueDays: 60, recipient: 'owner', invoiceNo: `BND-${line}` }), `등록 ${line}`);
    const fp: string = reg.note.fp;
    fps.push(fp);
    ok(await post(`/api/notes/${fp}/files`, 'supplierA', { kind: 'receipt', name: `인수증${line}(합성).png`, dataUrl: PNG, sha256: pngSha }), '인수증');
    ok(await post(`/api/notes/${fp}/verify`, 'att1', { review: { ...REVIEW, permitNo: 'SYN-BND-0001', vesselId: 'SYN-S-01' } }), '대조 1');
    ok(await post(`/api/notes/${fp}/verify`, 'att2', { review: REVIEW }), '대조 2');
    const adv = ok(await post(`/api/notes/${fp}/advance`, 'admin'), '선지급');
    assert.equal(adv.note.status, 'advanced');
  }
});

after(async () => { await app?.stop(); rmSync(DATA, { recursive: true, force: true }); });

test('G-034 외상 장부: 문구, ①~⑦ 칩(④는 늘 미확인), 입금 상태, 역할', async () => {
  const v = ok(await get('/api/receivables', 'supplierA'), '외상 장부');
  assert.equal(v.note, RECEIVABLES_NOTE);
  assert.equal(v.source, 'app+tools/reconcile.py');
  const rows = v.rows.filter((r: any) => fps.includes(r.fp));
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.questions.length, 7);
    const q4 = r.questions.find((q: any) => q.no === '④');
    assert.deepEqual([q4.state, q4.label], ['miss', '미확인']);
    assert.equal(r.pay, 'none', '만기 전, 입금 없음');
    assert.equal(r.payLabel, '없음');
    assert.match(r.permitNoMasked, /\*/);
    assert.equal(r.debtor, DEBTOR);
    assert.match(r.originLocation, /업체 보관 원본 적재허가서/);
    assert.ok(r.next);
  }
  assert.equal(v.counts.none >= 2, true);
  // 업체가 넣은 은행 내역으로 맞추면 그 입금이 붙는다(체인에 보내지 않는다)
  const up = ok(await post('/api/receivables', 'supplierA', { bank: `paid_on,remitter,amount,memo\n${v.asof},${DEBTOR},4000,BND-1 대금\n` }), '업체 은행 내역');
  assert.equal(up.rows.find((r: any) => r.invoiceNo === 'BND-1').pay, 'full');
  assert.equal(up.rows.find((r: any) => r.invoiceNo === 'BND-2').pay, 'none');
  assert.match(up.bankSource, /업체가 넣은/);
  // 역할: 다른 업체 403, 매입 금융회사는 업체를 골라야 한다, 공개 403
  refused(await get('/api/receivables?supplier=supplierA', 'supplierB'), 403, 'RoleNotAllowed');
  refused(await get('/api/receivables', 'admin'), 400, 'BadInput');
  assert.equal(ok(await get('/api/receivables?supplier=supplierA', 'admin'), '관리자').rows.length, v.rows.length);
  refused(await get('/api/receivables?supplier=supplierA', 'public'), 403, 'RoleNotAllowed');
});

test('G-036 영세율 첨부 목록(CSV)과 묶음(zip): 원본 위치 칸', async () => {
  const csv = await get('/api/receivables/zero-rate?format=csv', 'supplierA');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-disposition') ?? '', /attachment/);
  assert.match(csv.text, /원본 위치/);
  assert.match(csv.text, /BND-1/);
  assert.match(csv.text, /세무 판단이 아닙니다/);
  const zip = await get('/api/receivables/zero-rate?format=zip', 'supplierA');
  assert.equal(zip.status, 200);
  assert.equal(zip.buf.subarray(0, 4).toString('hex'), '504b0304');
  assert.ok(zip.buf.includes(Buffer.from('영세율첨부목록.csv')));
  // 같은 바이트의 파일(시험의 1×1 그림)은 한 번만 든다
  assert.ok(zip.buf.includes(Buffer.from(`_${pngSha.slice(0, 12)}.png`)), '앱 서버의 사본 파일이 묶음에 든다');
  assert.ok(zip.buf.includes(Buffer.from(`sha256 ${pngSha}`)), 'README 에 해시');
});

test('G-037 연체 등록 신청 묶음: 만기 전 송장은 담지 않는다, 문구', async () => {
  const b = ok(await get('/api/receivables/overdue', 'supplierA'), '연체 묶음');
  assert.equal(b.source, 'tools/overdue_bundle.py');
  assert.equal(b.minDays, 90);
  assert.equal(b.items.length, 0);
  assert.equal(b.note, OVERDUE_NOTE);
  assert.ok(b.markdown.includes(OVERDUE_NOTE));
  const md = await get('/api/receivables/overdue?format=md', 'supplierA');
  assert.equal(md.status, 200);
  assert.match(md.headers.get('content-type') ?? '', /markdown/);
  assert.match(md.text, /담은 송장 없음/);
});

test('G-038 일곱 질문 묶음: 머리말, 질문마다 서류·해시·자리·시각, ④ 미확인, 역할', async () => {
  const fp = fps[0];
  const j = ok(await get(`/api/notes/${fp}/bundle?format=json`, 'supplierA'), '묶음 json');
  assert.equal(j.header, QUORUM_NOTE);
  assert.equal(j.items.length, 7);
  const by = Object.fromEntries(j.items.map((it: any) => [it.no, it]));
  assert.equal(by['④'].answer, '미확인');
  assert.equal(by['④'].unconfirmed, true);
  assert.equal(by['①'].unconfirmed, false, '확정 기항이 있다');
  assert.deepEqual(by['②'].seats.sort(), [1, 2]);
  assert.equal(by['③'].docs[0].sha256, pngSha, '인수증 해시');
  assert.equal(by['⑦'].unconfirmed, false);
  assert.ok(j.history.some((h: any) => h.invoiceNo === 'BND-2'), '같은 업체–채무자의 다른 거래');
  assert.ok(!j.history.some((h: any) => h.invoiceNo === 'BND-1'), '자기 자신은 빼고');
  const md = await get(`/api/notes/${fp}/bundle?format=md`, 'admin');
  assert.equal(md.status, 200);
  assert.ok(md.text.includes(QUORUM_NOTE));
  assert.match(md.text, /\| ④ 실제로 실렸는가 \| 미확인 \| 미확인 \| 미확인 \| 미확인 \| 미확인 \|/);
  const zip = await get(`/api/notes/${fp}/bundle?format=zip`, 'att1');
  assert.equal(zip.buf.subarray(0, 4).toString('hex'), '504b0304');
  assert.ok(zip.buf.includes(Buffer.from('manifest.json')));
  refused(await get(`/api/notes/${fp}/bundle?format=md`, 'supplierB'), 403, 'RoleNotAllowed');
  refused(await get(`/api/notes/${fp}/bundle?format=md`, 'investor'), 403, 'RoleNotAllowed');
  refused(await get(`/api/notes/${fp}/bundle?format=pdf`, 'supplierA'), 400, 'BadInput');
});

test('G-050 당사자 기록 내보내기: 서버 없이 tools/export_party.py 가 잔액을 다시 센다', async () => {
  const r = await get('/api/export/party', 'supplierA');
  assert.equal(r.status, 200);
  const doc = JSON.parse(r.text);
  assert.equal(doc.kind, '알제 당사자 기록 내보내기');
  assert.equal(doc.notesSha256, createHash('sha256').update(JSON.stringify(doc.notes)).digest('hex'));
  assert.ok(doc.notes.some((n: any) => n.invoiceNo === 'BND-1' && n.files.some((f: any) => f.sha256 === pngSha) && n.txs.some((t: any) => t.action === 'advance' && t.tx)));
  const dir = join(DATA, 'party');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'party.json'), r.buf);
  const out = spawnSync('python3', ['-I', '-B', join(APP_ROOT, '..', 'tools', 'export_party.py'), '--in', join(dir, 'party.json')], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /파일 무결성\(sha256\): 맞음/);
  // 파일을 고치면 맞지 않는다
  doc.notes[0].repaid = String(BigInt(doc.notes[0].repaid) + 1n);
  writeFileSync(join(dir, 'bad.json'), JSON.stringify(doc));
  const bad = spawnSync('python3', ['-I', '-B', join(APP_ROOT, '..', 'tools', 'export_party.py'), '--in', join(dir, 'bad.json')], { encoding: 'utf8' });
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  refused(await get('/api/export/party', 'investor'), 403, 'RoleNotAllowed');
});

test('G-051 양도 통지서: 달 × 공급업체–채무자 쌍마다 한 장, 확정일자 빈칸, 종전 계좌 문장', async () => {
  const list = ok(await get('/api/notices', 'admin'), '통지서 목록');
  assert.equal(list.note, NOTICE_AFTER_NOTE);
  assert.ok(list.batches.length >= 1);
  const v = ok(await get(`/api/notices/${list.batches[0].batch}`, 'admin'), '통지서');
  const n = v.notices.find((x: any) => x.invoices.some((i: any) => i.fp === fps[0]));
  assert.ok(n, '선지급한 송장이 통지서에 든다');
  assert.deepEqual(n.invoices.map((i: any) => i.invoiceNo).filter((x: string) => x.startsWith('BND-')), ['BND-1', 'BND-2'], '같은 쌍의 두 송장이 한 장에');
  assert.equal(n.debtor.label, DEBTOR);
  assert.ok(n.markdown.includes(NOTICE_SECOND_PATH));
  assert.ok(n.markdown.includes('대법원 2000다2627'));
  assert.match(n.markdown, /확정일자: _{5,}/);
  assert.match(n.markdown, /종전 계좌\(공급업체 명의\) 그대로\(기본\)/);
  assert.equal(n.sha256, createHash('sha256').update(n.markdown).digest('hex'));
  const md = await get(`/api/notices/${v.batch}?format=md`, 'admin');
  assert.equal(md.status, 200);
  assert.ok(md.text.includes(`sha256 ${n.sha256}`));
  // 업체는 자기 통지서만, 공개는 볼 수 없다
  const b = await get(`/api/notices/${v.batch}`, 'supplierB');
  if (b.status === 200) assert.ok(!b.json.notices.some((x: any) => x.assignor.pubkey === n.assignor.pubkey));
  else refused(b, 404, 'NotFound');
  refused(await get('/api/notices', 'public'), 403, 'RoleNotAllowed');
  refused(await get('/api/notices/2026-1', 'admin'), 400, 'BadInput');
});

test('G-035 입금 미배분: 합이 같을 때만 송장마다 상환, 나누는 동안 화면 보류, 같은 송금 참조는 한 번', async () => {
  const asof = ok(await get('/api/receivables', 'supplierA'), '장부').asof;
  const line = { paidOn: asof, remitter: DEBTOR, amountUsd: 10_000, memo: 'BND 두 건 합쳐서', ref: 'SYN-UA-0001' };
  refused(await post('/api/unallocated', 'att1', line), 403, 'RoleNotAllowed');
  const p = ok(await post('/api/unallocated', 'admin', line), '미배분으로 묶기');
  assert.equal(p.added.length, 1);
  const id = p.added[0];
  refused(await post('/api/unallocated', 'admin', line), 409, 'AlreadyApplied');
  const item0 = p.view.items.find((i: any) => i.id === id);
  assert.equal(item0.status, 'open');
  assert.equal(item0.remitRef, createHash('sha256').update('REF|SYN-UA-0001').digest('hex'));
  assert.ok(p.view.candidates.some((c: any) => c.fp === fps[0]));

  // 남은 액면보다 많이, 같은 송장 두 번은 거절
  refused(await post(`/api/unallocated/${id}/split`, 'admin', { items: [{ fp: fps[0], amountUsd: 4_001 }] }), 400, 'TooMuch');
  refused(await post(`/api/unallocated/${id}/split`, 'admin', { items: [{ fp: fps[0], amountUsd: 1 }, { fp: fps[0], amountUsd: 1 }] }), 400, 'BadInput');
  // 합이 다르게 적으면 반영하지 않는다(화면 보류는 걸린다)
  const s1 = ok(await post(`/api/unallocated/${id}/split`, 'admin', { items: [{ fp: fps[0], amountUsd: 4_000 }, { fp: fps[1], amountUsd: 5_000 }] }), '나눔 1');
  assert.equal(s1.items.find((i: any) => i.id === id).diff.usd, 1_000);
  assert.equal(s1.holds[fps[0]], holdLabel(id));
  const held = ok(await get('/api/receivables', 'supplierA'), '보류 장부').rows.find((r: any) => r.fp === fps[1]);
  assert.equal(held.hold, holdLabel(id));
  assert.match(held.next, /입금 배분/);
  refused(await post(`/api/unallocated/${id}/apply`, 'admin'), 400, 'SumMismatch');
  assert.equal(ok(await get(`/api/notes/${fps[0]}`, 'admin'), '그대로').repaid.usd, 0, '합이 다르면 아무것도 보내지 않는다');

  // 합이 같으면 송장마다 같은 입금일·같은 송금 참조로 상환
  ok(await post(`/api/unallocated/${id}/split`, 'admin', { items: [{ fp: fps[0], amountUsd: 4_000 }, { fp: fps[1], amountUsd: 6_000 }] }), '나눔 2');
  const a = ok(await post(`/api/unallocated/${id}/apply`, 'admin'), '반영');
  assert.equal(a.ok, true, JSON.stringify(a.error));
  assert.equal(a.item.status, 'applied');
  assert.ok(a.item.splits.every((s: any) => s.applied && s.tx));
  const n0 = ok(await get(`/api/notes/${fps[0]}`, 'admin'), '채권 1');
  const n1 = ok(await get(`/api/notes/${fps[1]}`, 'admin'), '채권 2');
  assert.equal(n0.status, 'repaid');
  assert.equal(n1.status, 'repaid');
  assert.equal(n0.paidOn, n1.paidOn, '같은 입금일');
  assert.ok(n0.timeline.some((t: any) => t.action === 'repay_note' && t.ok && /입금 미배분/.test(t.label)));
  const v = ok(await get('/api/unallocated', 'att1'), '심사 담당 읽기');
  assert.deepEqual(v.holds, {});
  assert.equal(ok(await get('/api/receivables', 'supplierA'), '장부').rows.filter((r: any) => fps.includes(r.fp) && r.pay === 'full').length, 2);
  // 같은 송금 참조는 다시 묶지도, 은행 내역 대조로 다시 반영하지도 않는다
  refused(await post('/api/unallocated', 'admin', line), 409, 'AlreadyApplied');
  refused(await post(`/api/unallocated/${id}/apply`, 'admin'), 409, 'BadState');
  const st = ok(await post('/api/bank/statements', 'admin', { csv: `paid_on,remitter,amount,memo,ref\n${asof},${DEBTOR},10000,BND,SYN-UA-0001\n` }), '은행 내역');
  assert.ok(st.proposals.every((x: any) => x.fp === null || x.alreadyApplied), JSON.stringify(st.proposals));

  // 거두기: 반영 전이면 거둔다
  const p2 = ok(await post('/api/unallocated', 'admin', { ...line, ref: 'SYN-UA-0002', amountUsd: 50 }), '두 번째');
  const c = ok(await post(`/api/unallocated/${p2.added[0]}/cancel`, 'admin'), '거두기');
  assert.equal(c.items.find((i: any) => i.id === p2.added[0]).status, 'cancelled');
  refused(await post('/api/unallocated/99999/apply', 'admin'), 404, 'NotFound');
});
