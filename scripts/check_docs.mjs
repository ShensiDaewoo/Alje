// 문서와 코드가 어긋나지 않는지 검사한다.
//   node scripts/check_docs.mjs          어긋나면 목록을 찍고 1로 끝난다
//
// 1. 개수(명령, 시험, 실행 기록의 거래·거절·확인)는 코드와 최신 실행 기록에서 센다.
//    문서에 "명령 N개", "시험 N개", "거래 N건" 같은 표현이 있으면 그 숫자가 맞아야 한다.
// 2. 고쳐진 주장(예: "선장 서명이 우선특권을 만든다")이 다시 나타나면 잡는다.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const prog = 'programs/hangjeok';

const lib = read(`${prog}/src/lib.rs`);
const instructions = (lib.match(/^    pub fn \w+/gm) ?? []).length;
const unitTests = (read(`${prog}/src/logic.rs`).match(/#\[test\]/g) ?? []).length;
const testFiles = readdirSync(join(ROOT, prog, 'tests')).filter((f) => f.endsWith('.rs'));
const integration = testFiles.reduce((n, f) => n + (read(`${prog}/tests/${f}`).match(/#\[tokio::test\]/g) ?? []).length, 0);
const programTests = unitTests + integration;
const attack = ['hardening.rs', 'structure.rs'].reduce((n, f) => n + (read(`${prog}/tests/${f}`).match(/#\[tokio::test\]/g) ?? []).length, 0);
const toolTests = (read('tools/test_tools.py').match(/def test_/g) ?? []).length;
const errors = (read(`${prog}/src/errors.rs`).match(/#\[msg\(/g) ?? []).length;
const runs = readdirSync(join(ROOT, 'runs')).filter((f) => /^local-.*\.json$/.test(f)).sort();
const run = JSON.parse(read(`runs/${runs[runs.length - 1]}`)).summary;

const truth = { instructions, programTests, integration, unitTests, attack, toolTests, errors, tx: run.transactions, rejected: run.rejected, checks: run.checks };

// 숫자 규칙: [이름, 정규식(첫 괄호가 숫자), 맞아야 하는 값]
const RULES = [
  ['명령 개수', /명령\s*(\d+)\s*개/g, instructions],
  ['프로그램 시험 개수', /프로그램\s*시험\s*(\d+)\s*개/g, programTests],
  ['통합 시험 개수', /통합\s*(?:시험\s*)?(\d+)\s*개/g, integration],
  ['공격·구조 시험 개수', /공격(?:·구조)?\s*(?:시나리오\s*|시험\s*)?(\d+)\s*개/g, attack],
  ['도구 시험 개수', /도구\s*시험\s*(\d+)\s*개/g, toolTests],
  ['오류 코드 개수', /오류\s*(?:코드\s*)?(\d+)\s*개/g, errors],
  ['검증기 거래 건수', /(?:거래|트랜잭션)\s*(\d+)\s*건/g, run.transactions],
  ['의도한 거절 건수', /(?:의도한\s*)?거절\s*(\d+)\s*건/g, run.rejected],
  ['확인 개수', /확인\s*(\d+)\s*개\s*(?:가\s*)?(?:모두\s*)?일치/g, run.checks],
];

// 다시 나타나면 안 되는 옛 주장
const STALE = [
  ['선장 서명이 우선특권을 만든다는 주장', /선장 서명은 단순한 인수 확인이 아니다/],
  ['우대 선적국에 미국을 넣은 옛 목록', /라이베리아·마셜제도·미국/],
  ['옛 후순위·한도 권고', /후순위\s*(?:권고값은[^.]*)?10%[^.\n]*(?:선박\s*)?한도\s*3%|권고값 3%/],
  ['재현되지 않는 모의실험 값', /2\.52%/],
  ['"가짜를 만들 수 없는" 단정', /가짜를 만들 수 없는/],
  ['웹 화면이 없다는 옛 문장', /웹 화면\*{0,2}\s*\|\s*\*{0,2}아직 없음/],
  ['가압류 뒤 보증서로 해결된다는 주장', /LOU로 해결|보증서로 해결/],
  ['상생결제·전자채권과 같다는 표현', /상생결제(?:와|형)|전자채권(?:으로|과 같)/],
  ['"다시 오는 배"를 직전 2회로 쓴 정의(프로그램은 이번 입항 포함 2회)', /이번 입항 전 365일 안에, 같은 선박/],
  ['실태조사 표의 연도를 모른다는 옛 표기(2024년 보고서로 확인)', /III-15[^\n]*연도 미확인|연도 미확인\)? *\|[^\n]*III-15/],
  ['낮춘 조건을 기본 가격이라 부르는 표현(프로그램은 처음 조건으로 돈다)', /기본 가격은 낮춘|낮춘 조건\(기본\)|낮춘 조건\(연 12%\)을 기본/],
];

const FILES = ['README.md', ...readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md') && f !== 'plan-internal.md').map((f) => `docs/${f}`), 'web/template.html'];
const problems = [];
for (const f of FILES) {
  if (!existsSync(join(ROOT, f))) continue;
  const lines = read(f).split('\n');
  lines.forEach((line, i) => {
    if (/<!--\s*check:skip\s*-->/.test(line)) return;
    for (const [name, re, want] of RULES) {
      for (const m of line.matchAll(re)) {
        if (Number(m[1]) !== want) problems.push(`${f}:${i + 1} ${name}: 문서 ${m[1]}, 실제 ${want}  | ${line.trim().slice(0, 90)}`);
      }
    }
    for (const [name, re] of STALE) if (re.test(line)) problems.push(`${f}:${i + 1} 옛 주장(${name})  | ${line.trim().slice(0, 90)}`);
  });
}

console.log('실제 값:', truth);
if (problems.length) {
  console.log(`\n어긋난 곳 ${problems.length}개`);
  problems.forEach((p) => console.log('  ' + p));
  process.exit(1);
}
console.log('\n문서와 코드가 맞는다.');
