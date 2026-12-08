// e2e 도우미: Playwright 라이브러리(미리 깔린 것)를 찾고, 역할별 페이지를 열고, 단계마다 걸린 시간을 적는다.
// 시험은 화면만 쓴다. 서버 API 는 준비를 기다릴 때(run.mjs)만 부른다.
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';

const require = createRequire(import.meta.url);

/** 미리 깔린 playwright 를 찾는다(NODE_PATH, /opt/node-tools). @playwright/test 는 쓰지 않는다 */
export function loadPlaywright() {
  const cands = ['playwright', ...(process.env.NODE_PATH ?? '').split(':').filter(Boolean).map((p) => `${p}/playwright`), '/opt/node-tools/node_modules/playwright'];
  for (const c of cands) {
    try { return require(c); } catch { /* 다음 */ }
  }
  throw new Error('playwright 라이브러리를 찾지 못했다. NODE_PATH 에 playwright 가 있는 node_modules 를 넣으세요.');
}

export const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:28787';
const TIMINGS = process.env.E2E_TIMINGS;
const SHOTS = process.env.E2E_SHOTS;

let browserP = null;
export function browser() {
  if (!browserP) browserP = loadPlaywright().chromium.launch({ headless: true });
  return browserP;
}
export async function closeBrowser() {
  if (browserP) { const b = await browserP; browserP = null; await b.close(); }
}

/** 역할을 고른 새 창. 브라우저 시간대는 한국(체인 시각을 한국 시각으로 보인다) */
export async function open(role, opts = {}) {
  const b = await browser();
  const ctx = await b.newContext({
    viewport: opts.viewport ?? { width: 1280, height: 900 }, deviceScaleFactor: 1, timezoneId: 'Asia/Seoul', locale: 'ko-KR',
    isMobile: opts.mobile ?? false, hasTouch: opts.mobile ?? false, acceptDownloads: true,
  });
  await ctx.addInitScript((r) => { try { localStorage.setItem('hj-role', r); } catch { /* 없음 */ } }, role);
  const page = await ctx.newPage();
  page.setDefaultTimeout(opts.timeout ?? 20_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_ABORTED/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.errors = errors;
  return { ctx, page };
}

/** 화면이 그려졌다는 표지. 휴대폰의 뒤로 화살표 화면(SubScreen) 가운데에는 .page 틀 없이 .subscr 만 있는 것이 있다 */
export const SCREEN = 'main .page, main .subscr';

/** 해시 경로로 가서 화면이 다 읽힐 때까지 기다린다 */
export async function go(page, hash) {
  const url = `${BASE}/#${hash}`;
  // 같은 해시로 goto 하면 다시 읽지 않는다. 그때는 새로 고친다
  if (page.url() === url) await page.reload(); else await page.goto(url);
  await page.locator(SCREEN).first().waitFor();
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 20_000 });
}

/**
 * 휴대폰 너비(860px 이하)의 요약 화면(BriefWrap)에서 「자세히 보기」(줄이 많으면 「모두 보기 N건」)를 눌러 전체 화면을 연다.
 * 넓은 화면에는 요약 화면이 없으므로 부르지 않는다.
 */
export async function openFull(page) {
  const more = page.locator('main .bw:not(.full) .b-more').first();
  await more.waitFor();
  await more.click();
  await page.locator('main .bw.full').first().waitFor();
}

/** 역할 바꾸기(위 띠의 고르기 상자) */
export async function switchRole(page, role) {
  await page.selectOption('#role', role);
  await page.waitForFunction((r) => localStorage.getItem('hj-role') === r, role);
}

/** 단계 시간 재기. 끝에 run.mjs 가 모아 요약한다 */
export function timer(suite) {
  const rows = [];
  const t0 = Date.now();
  return {
    async step(name, fn) {
      const s = Date.now();
      try {
        return await fn();
      } finally {
        const ms = Date.now() - s;
        rows.push({ suite, step: name, ms });
        if (TIMINGS) appendFileSync(TIMINGS, JSON.stringify({ suite, step: name, ms }) + '\n');
      }
    },
    total() { return Date.now() - t0; },
    rows,
  };
}

export async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});
}

/** 실패한 화면을 남긴다(사람이 보려고) */
export async function onFail(page, name) {
  const dir = process.env.E2E_FAIL_DIR;
  if (!dir || !page) return;
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true }).catch(() => {});
}

/** 성공 알림이 뜰 때까지 기다린다. 거절 알림이 먼저 뜨면 그 내용으로 실패한다 */
export async function expectToastOk(page, titlePart, timeout = 30_000) {
  const ok = page.locator('.toast.ok', { hasText: titlePart }).first();
  const bad = page.locator('.toast.bad').first();
  const r = await Promise.race([
    ok.waitFor({ timeout }).then(() => 'ok'),
    bad.waitFor({ timeout }).then(() => 'bad'),
  ]);
  if (r === 'bad') throw new Error(`거절 알림: ${await bad.innerText()}`);
  return ok;
}

/** 한국 시각 오늘 날짜(은행 내역의 입금일) */
export const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

/** 작은 합성 인수증 그림(PNG). 브라우저가 JPEG 으로 줄여 올린다 */
export function receiptPng(seed = 1) {
  const w = 96, h = 64;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const ink = (y % 12 === 6 && x > 8 && x < 88) || (x > 60 && x < 84 && y > 40 && y < 58 && (x + y + seed) % 5 === 0);
      raw[o] = ink ? 30 : 247; raw[o + 1] = ink ? 30 : 245; raw[o + 2] = ink ? 60 : 238;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** 서로 겹치지 않는 합성 허가번호 */
export function permitNo(tag) {
  const n = String(Date.now() % 1_000_000).padStart(6, '0');
  return `E2E-2026-030C${tag}${n}-01`;
}

/** 허가서 마법사 1단계: 서식 칸을 손으로 채운다 */
export async function fillPermitFields(page, f) {
  await page.fill('#permitNo', f.permitNo);
  await page.fill('#bizRegNo', f.bizRegNo ?? '000-00-00011(합성)');
  await page.fill('#entryNo', f.entryNo ?? '2026-SYN-E2E');
  await page.fill('#vesselName', f.vessel);
  await page.locator('#nationality').waitFor();
  await page.waitForFunction(() => (document.querySelector('#nationality')?.value ?? '') !== '', null, { timeout: 10_000 }).catch(() => {});
  if (!(await page.inputValue('#nationality'))) await page.fill('#nationality', f.nationality ?? '라이베리아');
  await page.fill('#totalUsd', String(f.totalUsd));
  await page.fill('#masterName', f.masterName ?? 'MASTER(합성)');
  await page.check('label.check:has-text("선장 서명과 본선 스탬프") input');
}

/** 허가서 마법사 3단계: 송장 줄 하나 */
export async function fillLine(page, i, l) {
  const card = page.locator(`[data-line-card="${i}"]`);
  const field = (label) => card.locator('.field', { hasText: label }).locator('input').first();
  if (l.line !== undefined) await field('순번').fill(String(l.line));
  if (l.invoiceNo !== undefined) await field('송장번호').fill(l.invoiceNo);
  await field('발주 회사').fill(l.debtor);
  await field('액면(US$)').fill(String(l.face));
  await field('만기(일)').fill(String(l.dueDays));
  const rec = { buyer: '발주 법인', owner: '선장 및 선주', charterer: '용선자·관리회사' }[l.recipient ?? 'owner'];
  await card.locator('.seg label', { hasText: rec }).click();
}

/** 그림 위에서 끌어 상자를 그린다(그림 좌표 → 화면 좌표) */
export async function dragBox(page, canvas, from, to) {
  // 끌 자리를 화면 가운데로 굴린다(화면 밖 좌표에는 포인터 이벤트가 가지 않는다)
  const size = await canvas.evaluate((c, ys) => {
    const r = c.getBoundingClientRect();
    window.scrollBy(0, r.top + ((ys[0] + ys[1]) / 2 / c.height) * r.height - window.innerHeight / 2);
    return { w: c.width, h: c.height };
  }, [from[1], to[1]]);
  const box = await canvas.boundingBox();
  const sx = box.width / size.w, sy = box.height / size.h;
  await page.mouse.move(box.x + from[0] * sx, box.y + from[1] * sy);
  await page.mouse.down();
  await page.mouse.move(box.x + (from[0] + to[0]) / 2 * sx, box.y + (from[1] + to[1]) / 2 * sy, { steps: 4 });
  await page.mouse.move(box.x + to[0] * sx, box.y + to[1] * sy, { steps: 4 });
  await page.mouse.up();
}

/** 채권 화면의 행동 단추를 눌러 대화창에서 보낸다 */
export async function act(page, action, { confirm = true } = {}) {
  const btn = page.locator(`[data-action="${action}"]`).first();
  await btn.waitFor();
  // 다른 창의 서명이 알림(SSE)으로 들어와 단추가 열릴 때까지 조금 기다린다
  const open = await page.waitForFunction((a) => document.querySelector(`[data-action="${a}"]`)?.getAttribute('aria-disabled') !== 'true', action, { timeout: 10_000 }).then(() => true, () => false);
  if (!open) throw new Error(`${action} 단추가 막혀 있다: ${await btn.getAttribute('title')}`);
  await clearToasts(page);
  await btn.click();
  if (confirm) await page.locator(`[data-confirm="${action}"]`).click();
}

/** 막힌 단추를 눌러 "그래도 보내서 거절 보기" */
export async function forceRejected(page, action) {
  const btn = page.locator(`[data-action="${action}"]`).first();
  await btn.waitFor();
  // aria-disabled 단추도 사람은 누를 수 있다(까닭 상자가 열린다). Playwright 는 막힌 단추로 보므로 force 로 누른다
  if (!(await page.locator(`[data-force="${action}"]`).isVisible())) await btn.click({ force: true });
  await page.locator(`[data-force="${action}"]`).click();
  const box = page.locator('.errbox').first();
  await box.waitFor({ timeout: 30_000 });
  return box;
}

/** 화면의 금액 글자 "$12,345.60" → 숫자 */
export const dollars = (s) => Number(String(s).replace(/[^0-9.\-−]/g, '').replace('−', '-'));

/** 숫자판(Fig)의 값 글자 */
export async function figValue(page, label) {
  // 업체 대시보드의 기본 화면은 요약만 보인다(시안 11). 줄을 눌러 펼친 뒤 읽는다
  const brief = page.locator('.dash-brief .briefrow').first();
  if (await brief.count()) await brief.click();
  return (await page.locator('.fig, .stat3 .st', { has: page.locator('.k', { hasText: label }) }).first().locator('.v').innerText()).trim();
}

/** 떠 있는 알림을 닫는다(오른쪽 아래 알림이 단추를 가릴 때 사람이 하는 일) */
export async function clearToasts(page) {
  // 알림의 × 를 누른다(나타나는 움직임이 끝나기를 기다리지 않는다). 그사이 저절로 닫힌 알림은 건너뛴다
  await page.evaluate(() => document.querySelectorAll('.toast .x').forEach((b) => b.click()));
  await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 2000 }).catch(() => {});
}

/** README 용 화면 사진: E2E_README_SHOTS 폴더에 http-<이름>.png(보이는 창만, 배율 1). 알림은 닫고, 고른 요소를 위로 올려 찍는다 */
export async function readmeShot(page, name, { top = null } = {}) {
  const dir = process.env.E2E_README_SHOTS;
  if (!dir) return;
  await clearToasts(page);
  await page.evaluate((sel) => {
    const el = sel ? document.querySelector(sel) : null;
    if (!el) { window.scrollTo(0, 0); return; }
    el.scrollIntoView({ block: 'start' });
    const head = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
    window.scrollBy(0, -(Math.max(0, head) + 12));
  }, top);
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${dir}/http-${name}.png` });
}

/**
 * 심사 화면(/a/review/:fp): 원본 허가번호와 선박 번호(합성선은 SYN-이름표)로 허가 지문을 다시 맞추고 점검표 칸을 채운다.
 * match=false 면 "다름" 결과를 기다린다
 */
export async function reviewChecks(page, { permitNo, vesselId, checks = ['q2', 'q3', 'q5', 'q7', 'ext'], match = true }) {
  await page.fill('#rv-permitNo', permitNo);
  await page.fill('#rv-vesselId', vesselId);
  await page.locator('[data-testid="permit-check"]').click();
  await page.locator(`[data-testid="permit-result"][data-match="${match ? 'yes' : 'no'}"]`).waitFor();
  for (const q of checks) await page.check(`[data-q="${q}"]`);
}

/** 심사 화면에서 허가 지문을 맞추고 점검표를 채운 뒤 대조 서명을 보낸다 */
export async function reviewAndSign(page, opts) {
  await reviewChecks(page, opts);
  await clearToasts(page);
  await page.locator('[data-testid="sign-verify"]').click();
}
