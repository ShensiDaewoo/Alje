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
// 화면에 쓰는 개수는 손으로 적지 않고 코드에서 센다(문서와 코드가 어긋나지 않게).
const root = join(HERE, '..');
const prog = join(root, 'programs', 'hangjeok');
const lib = readFileSync(join(prog, 'src', 'lib.rs'), 'utf8');
const instructions = (lib.match(/^    pub fn \w+/gm) ?? []).length;
const unitTests = (readFileSync(join(prog, 'src', 'logic.rs'), 'utf8').match(/#\[test\]/g) ?? []).length;
const testFiles = readdirSync(join(prog, 'tests')).filter((f) => f.endsWith('.rs'));
const integrationTests = testFiles.reduce((n, f) => n + (readFileSync(join(prog, 'tests', f), 'utf8').match(/#\[tokio::test\]/g) ?? []).length, 0);
const attackTests = ['hardening.rs', 'structure.rs'].reduce((n, f) => n + (readFileSync(join(prog, 'tests', f), 'utf8').match(/#\[tokio::test\]/g) ?? []).length, 0);
const toolTests = ['test_tools.py', 'test_bundles.py', 'test_sources.py'].reduce((n, f) => n + (readFileSync(join(root, 'tools', f), 'utf8').match(/def test_/g) ?? []).length, 0);
const meta = { instructions, unitTests, integrationTests, attackTests, toolTests, run: file.split('/').pop() };
// 실제 기록 한 줄(시연선 V-01): 공개 입항 기록에서 재현 시험의 그 배(PORT-MIS 선박 번호로만 찾는다)의 첫 기항 체류 시간만 넣는다.
// 선명·날짜·시각·선석·대리점은 화면에 넣지 않는다(부록_하지않는말 84·101번). tests/replay_busan.rs와 같은 줄이다
const REAL_VESSEL_ID = 'HOJY';
const realRecord = (() => {
  const csv = readFileSync(join(root, 'data', 'portmis', 'calls.csv'), 'utf8').trim().split('\n');
  const head = csv[0].split(',');
  const [iv, ia, id] = ['vessel', 'arr', 'dep'].map((k) => head.indexOf(k));
  const rows = csv.slice(1).map((l) => l.split(',')).filter((c) => c[iv] === REAL_VESSEL_ID && c[id]).sort((x, y) => x[ia].localeCompare(y[ia]));
  if (!rows.length) throw new Error('calls.csv에서 시연선 V-01의 줄을 찾지 못했다');
  const t = (s) => Date.parse(s.replace(' ', 'T') + ':00Z');
  return { label: '시연선 V-01', dwellHours: Math.round((t(rows[0][id]) - t(rows[0][ia])) / 360000) / 10 };
})();
// 시범 풀 손실표(모의): sim/results/pilot_v6.md 1-2절 표를 그대로 읽는다(손으로 옮겨 적지 않는다)
const pilotLoss = (() => {
  const md = readFileSync(join(root, 'sim', 'results', 'pilot_v6.md'), 'utf8').split('\n');
  const at = md.findIndex((l) => l.startsWith('### 1-2'));
  const rows = [];
  for (let i = at + 1; i < md.length && !(rows.length && !md[i].startsWith('|')); i++) {
    if (!md[i].startsWith('|') || /^\|[-|]+\|$/.test(md[i]) || md[i].includes('일어난 일')) continue;
    rows.push(md[i].split('|').slice(1, -1).map((c) => c.trim()));
  }
  if (at < 0 || !rows.length) throw new Error('sim/results/pilot_v6.md 1-2절 표를 찾지 못했다');
  return rows;
})();
// 공용 등록부 경합 시험(로컬, 네이티브)의 가장 최근 기록에서 결과 줄만 넣는다. 선지급과 묶이지 않았다(설계)
const registryRace = (() => {
  const f = readdirSync(runs).filter((x) => /^registry-race-.*\.txt$/.test(x)).sort().pop();
  if (!f) return null;
  const t = readFileSync(join(runs, f), 'utf8');
  const m = /^test only_the_first_financier_claims_an_invoice \.\.\. (\w+)$/m.exec(t);
  return m ? { file: f, result: m[1] } : null;
})();
const slim = { steps: rec.steps.map(({ n, scene, label, rejected }) => ({ n, scene, label, rejected })), checks: rec.checks.map(({ scene, label, actual }) => ({ scene, label, actual })),
  snapshots: rec.snapshots, lossSplit: rec.lossSplit, summary: rec.summary, meta, realRecord, pilotLoss, registryRace };
const html = readFileSync(join(HERE, '..', 'web', 'template.html'), 'utf8').replace('/*__DATA__*/null', JSON.stringify(slim).replace(/</g, '\\u003c'));
writeFileSync(join(HERE, '..', 'web', 'index.html'), html);
console.log(`web/index.html ← ${file} (${(html.length / 1024).toFixed(0)}KB)`, meta);
