// runs/ 의 가장 최근 로컬 실행 기록을 읽어 web/index.html 을 만든다(데이터를 안에 넣은 한 파일).
//   node scripts/build_web.mjs [runs/파일.json]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const runs = join(HERE, '..', 'runs');
const file = process.argv[2] ?? join(runs, readdirSync(runs).filter((f) => /^local-.*\.json$/.test(f)).sort().pop());
const rec = JSON.parse(readFileSync(file, 'utf8'));
if (!rec.snapshots || !rec.lossSplit) throw new Error(`${file}에 스냅샷이 없다. 새 흐름 스크립트로 다시 실행해야 한다`);
// 서명과 주소는 화면에 쓰지 않으므로 뺀다.
const slim = { steps: rec.steps.map(({ n, scene, label, rejected }) => ({ n, scene, label, rejected })), checks: rec.checks.map(({ scene, label, actual }) => ({ scene, label, actual })),
  snapshots: rec.snapshots, lossSplit: rec.lossSplit, summary: rec.summary };
const html = readFileSync(join(HERE, '..', 'web', 'template.html'), 'utf8').replace('/*__DATA__*/null', JSON.stringify(slim).replace(/</g, '\\u003c'));
writeFileSync(join(HERE, '..', 'web', 'index.html'), html);
console.log(`web/index.html ← ${file} (${(html.length / 1024).toFixed(0)}KB)`);
