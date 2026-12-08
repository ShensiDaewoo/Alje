// 오프라인 모의 빌드(dist-mock)에서 공개·투자자 화면 추가분과 공용 등록부 시연을 눌러 보는 점검.
//   npm -w web run build:mock && NODE_PATH=$(npm root -g) npm -w web run smoke:public
// 서버 e2e(e2e/tests/3a-public-registry.test.mjs)와 같은 것을 모의에서 본다: 공개 단서·실제 기록 한 줄, 업체 이름 가림,
// 등록부 이중 잡기 거절(AlreadyClaimed)·목록에 없는 키 거절(NotFinancier), 값 0인 지분 정리 막힘(BadStatus), 입항 경보.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../dist-mock');
if (!existsSync(join(root, 'index.html'))) { console.error('dist-mock 이 없습니다. 먼저 npm -w web run build:mock'); process.exit(2); }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = join(root, p);
  if (!f.startsWith(root) || !existsSync(f)) { res.statusCode = 404; res.end('없음'); return; }
  res.setHeader('Content-Type', TYPES[extname(f)] || 'application/octet-stream');
  res.end(await readFile(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const results = [];
const problems = [];
const errors = [];
const step = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (e) { results.push(`FAIL ${name}: ${String(e.message || e).split('\n')[0]}`); problems.push(name); }
};
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ko-KR' });
await ctx.addInitScript(() => { try { localStorage.setItem('hj-role', 'public'); } catch { /* 없음 */ } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(400); };
await page.goto(base + '#/p');
await page.waitForSelector('#role');
const SUPPLIERS = ['영도 선용품 A', '남항 선박용품 B'];

await step('공개 개요: 단서와 실제 기록 한 줄', async () => {
  await page.waitForSelector('[data-testid=public-note]');
  const rr = await page.locator('[data-testid=real-record]').innerText();
  expect(/체류 21\.9시간/.test(rr), rr);
});
await step('배 화면(합성선 S-07): 입항 경보, 업체 이름 없음', async () => {
  await page.locator('a:visible', { hasText: '합성선 S-07' }).first().click();
  await page.waitForSelector('[data-testid=arrival-alert]');
  await page.waitForSelector('[data-testid=call-alert]');
  const t = await page.locator('main').innerText();
  for (const s of SUPPLIERS) expect(!t.includes(s), `업체 이름 ${s}`);
});
await step('채무자 화면: 쓰는 규칙, 업체 이름 없음', async () => {
  await go('/p');
  await page.locator('a', { hasText: '관리회사 M(합성)' }).first().click();
  await page.waitForSelector('[data-testid=debtor-use-rule]');
  await page.waitForSelector('[data-testid=group-cap]');
  const t = await page.locator('main').innerText();
  for (const s of SUPPLIERS) expect(!t.includes(s), `업체 이름 ${s}`);
});
await step('공용 등록부: 1 잡기 → 2 거절 → 목록에 없는 키 거절', async () => {
  await go('/p/registry');
  await page.waitForSelector('[data-testid=registry-label]');
  const opts = await page.locator('[data-testid=registry-fp] option').evaluateAll((os) => os.map((o) => o.value));
  await page.selectOption('[data-testid=registry-fp]', opts[0]);
  await page.click('[data-testid=claim-fin1]');
  await page.waitForSelector('[data-testid=registry-last] >> text=체인이 받았습니다');
  await page.click('[data-testid=claim-fin2]');
  await page.waitForSelector('[data-testid=registry-last] >> text=AlreadyClaimed');
  await page.selectOption('[data-testid=registry-fp]', opts[1]);
  await page.click('[data-testid=claim-outsider]');
  await page.waitForSelector('[data-testid=registry-last] >> text=NotFinancier');
});
await step('풀: 값 0인 지분 정리 막힘과 까닭, 그래도 보내면 BadStatus', async () => {
  await go('/i');
  await page.waitForSelector('[data-testid=write-down-junior] [data-testid=write-down-reason]');
  expect(await page.locator('[data-testid=write-down-junior] [data-testid=write-down-btn]').isDisabled(), '단추가 열려 있다');
  await page.click('[data-testid=write-down-junior] [data-testid=write-down-force]');
  await page.waitForSelector('.errbox >> text=BadStatus');
  await page.waitForSelector('[data-testid=junior-split]');
  await page.waitForSelector('[data-testid=pilot-loss]');
});
await step('휴대폰 폭(390px): 공개 배 화면 가로 넘침 없음', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/p');
  const noOver = async (where) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over <= 1, `${where}: 가로로 ${over}px 넘침`);
  };
  // 휴대폰 간단 화면은 배 네 줄만 보인다. 「선박 N건 모두 보기」를 눌러 전체 목록을 연다
  await page.locator('button.pub-count:visible').click();
  await page.locator('a:visible', { hasText: '합성선 S-07' }).first().click();
  // 배 화면도 요약(뒤로 화살표 화면)이 먼저 나온다. 입항 경보는 「자세히 보기」 뒤에 있다
  await page.waitForSelector('[data-testid=vessel-m]');
  await noOver('배 요약 화면');
  await page.locator('[data-testid=vessel-m] button', { hasText: '자세히 보기' }).click();
  await page.waitForSelector('[data-testid=arrival-alert]', { state: 'visible' });
  await noOver('배 전체 화면');
});

await browser.close();
server.close();
console.log(results.join('\n'));
if (errors.length) console.log('\n콘솔 오류:\n' + errors.join('\n'));
const bad = problems.length + errors.length;
console.log(bad ? `\n실패 ${problems.length}단계, 콘솔 오류 ${errors.length}줄` : '\n모두 통과');
process.exit(bad ? 1 : 0);
