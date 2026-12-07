// 재생 화면(web/index.html)을 머리 없는 브라우저로 열어 본다.
//   node scripts/build_web.mjs && node scripts/check_replay.mjs
// playwright 라이브러리는 NODE_PATH(예: $(npm root -g)) 또는 /opt/node-tools/node_modules에서 찾는다.
// 보는 것: 콘솔 오류·경고 0, 넓은 화면과 휴대폰 390px에서 가로로 넘치지 않음,
//   손실 칸이 시범 풀 모의 줄로 시작하고 흐름 장면 7은 접혀 있음(합성 극단 사례),
//   실제 기록 줄은 시연선 V-01의 체류 시간만 보임(날짜·시각 없음).
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const cands = ['playwright', ...(process.env.NODE_PATH ?? '').split(':').filter(Boolean).map((p) => `${p}/playwright`), '/opt/node-tools/node_modules/playwright'];
let pw = null;
for (const c of cands) { try { pw = require(c); break; } catch { /* 다음 */ } }
if (!pw) { console.error('playwright 라이브러리를 찾지 못했다. NODE_PATH에 playwright가 있는 node_modules를 넣는다.'); process.exit(2); }

const page = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'index.html')).href;
const problems = [];
const browser = await pw.chromium.launch();
try {
  for (const [w, h, tag] of [[1280, 900, '넓은 화면'], [390, 844, '휴대폰 390px']]) {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${tag}: 콘솔 ${m.type()} ${m.text()}`); });
    p.on('pageerror', (e) => problems.push(`${tag}: 페이지 오류 ${e.message}`));
    await p.goto(page);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    if (sw > w) problems.push(`${tag}: 가로로 넘친다(scrollWidth ${sw})`);
    const real = (await p.textContent('#realCard')) ?? '';
    if (!/실제 기록\s*시연선 V-01 · 체류 [\d.]+시간/.test(real)) problems.push(`${tag}: 실제 기록 줄이 없다 | ${real.slice(0, 80)}`);
    if (/\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/.test(real)) problems.push(`${tag}: 실제 기록 줄에 날짜·시각이 보인다`);
    const pilot = (await p.textContent('#pilotCard')) ?? '';
    if (!/^모의 · 시범 풀/.test(pilot.trim()) || !/4,800만 원 전액 미지급 → 후순위 4,800만 원, 선순위 0/.test(pilot)) problems.push(`${tag}: 손실 칸이 시범 풀 모의 줄로 시작하지 않는다 | ${pilot.slice(0, 80)}`);
    if (await p.$eval('#scene7', (d) => d.open)) problems.push(`${tag}: 흐름 장면 7이 처음부터 펼쳐져 있다`);
    const s7 = (await p.textContent('#scene7 summary')) ?? '';
    if (!/합성 극단 사례/.test(s7)) problems.push(`${tag}: 흐름 장면 7에 "합성 극단 사례" 표시가 없다`);
    const order = await p.evaluate(() => {
      const L = document.getElementById('loss');
      return [...L.querySelectorAll('#pilotCard, #scene7')].map((e) => e.id);
    });
    if (order.join() !== 'pilotCard,scene7') problems.push(`${tag}: 손실 칸 순서가 다르다(${order.join()})`);
    const scenes = await p.$$eval('#scenes summary', (x) => x.map((e) => e.textContent ?? ''));
    if (scenes.some((t) => /인수증만/.test(t))) problems.push(`${tag}: 장면 이름에 "인수증만"이 남았다`);
    await p.close();
  }
} finally {
  await browser.close();
}
if (problems.length) {
  console.log(`재생 화면에서 어긋난 곳 ${problems.length}개`);
  problems.forEach((x) => console.log('  ' + x));
  process.exit(1);
}
console.log('재생 화면: 콘솔 오류 없음, 390px에서 넘치지 않음, 손실 칸은 시범 풀 모의 줄부터, 장면 7은 접힘, 실제 기록은 체류 시간만.');
