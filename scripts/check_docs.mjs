// 문서와 코드가 어긋나지 않는지 검사한다.
//   node scripts/check_docs.mjs          어긋나면 목록을 찍고 1로 끝난다
//
// 1. 개수(명령, 시험, 실행 기록의 거래·거절·확인)는 코드와 최신 실행 기록에서 센다.
//    문서에 "명령 N개", "시험 N개", "거래 N건" 같은 표현이 있으면 그 숫자가 맞아야 한다.
//    "명령, 오류 코드 | 31개, 43개"처럼 이름 둘에 숫자 둘을 나란히 쓴 것도 센다.
//    최신 실행 기록은 runs/local-*.json을 이름순으로 늘어놓은 마지막 것이다.
//    한 줄이 옛 실행 기록 하나(runs/에 있는 local-*.json)를 이름으로 가리키면, 그 줄의 거래·거절·확인은
//    가리킨 기록과 대조한다(지난 판을 다룬 검토 기록이 그때의 기록을 인용하는 경우).
// 2. 고쳐진 주장(예: "선장 서명이 우선특권을 만든다")과 하지 않기로 한 말(옛 표어, "기항채권",
//    "우대 선적국", 85% 가격을 기본처럼 쓴 값, "공개 규칙으로 검산" 등)이 다시 나타나면 잡는다.
// 3. README.md와 web/template.html의 "흐름 한 번에 약 X SOL"이 최신 실행 기록의 solSpent(소수 둘째 자리)와 같은지 본다.
//
// 대상: README.md, docs/*.md(옛 판 보관본 docs/plan-internal.md는 뺀다), web/template.html.
//       기획서 사본 docs/plan.md가 있으면 그것도 본다.
//       코드 주석도 옛 말을 되풀이하지 않게 programs/hangjeok/src/*.rs, programs/hangjeok/tests/*.rs, tools/*.py에서는
//       2번(옛 주장)만 검사한다(코드의 숫자는 문서의 개수 표현이 아니다).
// 미룬 것: DEFER에 적은 파일·규칙의 어긋남은 목록에 찍되 실패로 세지 않는다(이 검사를 고치는 쪽이 손댈 수 없는
//       문서를 다른 작업이 고칠 때까지만 둔다). 그 어긋남이 없어지면 "지울 것"으로 알린다.
// 건너뛰기: 근거 있는 비교 언급(예: "선장 서명 85%면 연 19.8%")은 같은 줄에 <!-- check:skip -->를 단다(코드에서는 // check:skip, # check:skip).
//       옛 말을 따옴표로 인용하면서 "쓰지 않는다", "하지 않는 말", "지웠다", "→ (대신 하는 말)"을 적은 줄도 건너뛴다.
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
const latestRun = runs[runs.length - 1];
const runRecord = JSON.parse(read(`runs/${latestRun}`));
const run = runRecord.summary;
const runSummary = (name) => (name === latestRun ? run : JSON.parse(read(`runs/${name}`)).summary);
// 흐름 한 번에 든 SOL(실행 기록의 solSpent, 소수 둘째 자리)
const solPerFlow = Number(runRecord.solSpent).toFixed(2);

const truth = { instructions, programTests, integration, unitTests, attack, toolTests, errors, tx: run.transactions, rejected: run.rejected, checks: run.checks, solPerFlow };

// 숫자 규칙: [이름, 정규식(괄호마다 숫자 하나), 맞아야 하는 값(괄호가 둘 이상이면 차례대로 배열)]
const RULES = [
  // "명령, 오류 코드 | 31개, 43개", "명령과 오류 코드 32개, 45개"처럼 이름 둘에 숫자 둘을 나란히 쓴 표현
  ['명령·오류 코드 개수(나란히)', /명령\s*(?:,|·|과|와)\s*오류\s*(?:코드)?\s*(?:\|\s*)?(?:은|는|이|가)?\s*(\d+)\s*개\s*(?:,|·|와|과|\/)\s*(\d+)\s*개/g, [instructions, errors]],
  ['명령 개수', /명령\s*(\d+)\s*개/g, instructions],
  ['프로그램 시험 개수', /프로그램\s*시험\s*(\d+)\s*개/g, programTests],
  ['통합 시험 개수', /통합\s*(?:시험\s*)?(\d+)\s*개/g, integration],
  ['공격·구조 시험 개수', /공격(?:·구조)?\s*(?:시나리오\s*)?(?:와\s*구조\s*)?(?:시험\s*)?(\d+)\s*개/g, attack],
  ['도구 시험 개수', /도구\s*시험\s*(\d+)\s*개/g, toolTests],
  ['오류 코드 개수', /오류\s*(?:코드\s*)?(\d+)\s*개/g, errors],
];
// 실행 기록에서 오는 규칙: 줄이 가리키는 기록(없으면 최신 기록)의 summary와 대조한다
const RUN_RULES = (s) => [
  ['검증기 거래 건수', /(?:거래|트랜잭션)\s*(\d+)\s*건/g, s.transactions],
  ['의도한 거절 건수', /(?:의도한\s*)?거절\s*(\d+)\s*건/g, s.rejected],
  ['확인 개수', /확인\s*(\d+)\s*개\s*(?:가\s*)?(?:모두\s*)?일치/g, s.checks],
];
const namedRun = (line) => {
  const names = [...new Set([...line.matchAll(/local-[0-9T-]+Z\.json/g)].map((m) => m[0]))].filter((n) => runs.includes(n));
  return names.length === 1 ? names[0] : latestRun;
};

// 미룬 것: [파일, 규칙 이름, 이유]. 이 검사를 고치는 쪽이 손댈 수 없는 문서의 어긋남만 둔다
const DEFER = [
  ['docs/app-design.md', '명령 개수', '앱 설계 문서는 앱 작업이 고친다(app/README.md는 이미 명령 35개)'],
  ['docs/app-design.md', '오류 코드 개수', '앱 설계 문서는 앱 작업이 고친다(오류 표는 errors.rs에서 생성)'],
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
  ['낮춘 조건을 기본 가격이라 부르는 표현(수수료 표는 설정값이다. 시험 기본값은 처음 조건, 흐름과 화면은 낮춘 조건이고, 낮춘 조건은 운영 제안이다)', /기본 가격은 낮춘|기본 가격을 낮춘|낮춘 조건\(기본\)|낮춘 조건\(연 12%\)을 기본/],
  // 2회차 판정과 부록_하지않는말에서 더한 것
  ['옛 표어(→ "배로 거래를 찾고, 송장마다 돈 낼 회사를 확인한다")', /숨을\s*수\s*없|숨어도|숨을\s*수\s*있어도/],
  ['"기항채권"(→ 외항선 납품 채권)', /기항채권/],
  ['검증자 세 곳(→ 매입 금융회사의 심사 담당 두 사람과 공개 입항 기록 대조)', /검증자\s*(?:3|세)\s*곳|(?:3|세)\s*곳\s*중\s*(?:2|두)\s*곳/],
  ['"우대 선적국"·"비우대"(→ 우선특권 인정 선적국·그 밖)', /우대\s*(?:선적국|등급|국)|비우대|우대\s*\(라이베리아|등급\s*"우대"/],
  ['85% 가격을 기본처럼(연 19.8%. 기본 경로는 서류 대조 75%의 연 22.4%)', /연\s*(?:약\s*)?19\.8%/],
  ['85% 가격을 기본처럼(낮춘 조건 연 12.0%. 기본 경로는 연 13.6%)', /낮춘\s*조건[^\n]{0,25}연\s*(?:약\s*)?12(?:\.0)?%/],
  ['첫 시범 풀 후순위 15%(→ 20%. 15%는 채무자가 흩어진 뒤의 비교안)', /(?:첫|시범|권고)[^\n|]{0,25}후순위\s*15%|후순위\s*15%\s*\(?권고|풀의\s*15%/],
  ['허수아비 비교("배만 보던 예전 방식")', /배만\s*보던|배의\s*이력만\s*봤다면|예전\s*방식이면/],
  ['단서 없는 212억 원(→ 75%·낮춘 조건 192억 원과 가동률 표)', /212\s*억/],
  ['옛 손실 배분(13,000 = 600 + 10,400 + 2,000)', /10,400/],
  ['통지를 채무자당 한 번으로 쓴 말(→ 매입 묶음마다 확정일자 있는 통지)', /고객확인(?:과|·)\s*통지는\s*채무자당|통지\s*수령과\s*지급처\s*확인\s*1회|통지는\s*채무자당\s*한\s*번/],
  ['리스채권 차주 조기경보 제안(채권을 사지 않는 쪽에 이력을 주는 것은 닫아 둔 기능)', /리스채권\s*차주[^\n]{0,30}조기경보|조기경보\s*후보/],
  ['선박 점수를 값의 근거로 쓴 말(→ 채무자 그룹 점수, 채무자를 모를 때만 배 쪽 기록)', /(?:선박|배의)\s*점수(?:\([^)]*\))?로\s*(?:등급|값)/],
  ['수리 대금을 첫 대상처럼 쓴 말(수리에는 적재허가서가 없다)', /수리를\s*해\s*(?:준|주고)|부산\s*수리\s*업계는/],
  // 3회차 검토에서 더한 것
  ['독립 검증자·독립된 증거(→ 검증 키 3개. 관문 2의 서류 대조는 매입 금융회사 안의 두 사람이다)', /독립\s*(?:된\s*)?(?:검증자|증거)/],
  // 3회차 판정에서 더한 것
  ['공개 규칙으로 검산(→ 체인은 매입 금융회사가 배포할 매입·정산 규칙의 실행 명세. 첫 실증은 체인 밖)', /공개(?:된)?\s*규칙으로\s*검산|검산할\s*수\s*있/],
  ['서로 다른 원천(→ 서류는 공급업체가 내놓고 매입 금융회사의 두 사람이 원본과 대조한다. 원천은 하나다)', /서로\s*다른\s*원천/],
  ['이력이 쌓인 선박부터 선지급(→ 관문 2에서 서류 대조 뒤, 확인된 채무자 그룹의 이력으로)', /이력이\s*쌓인\s*선박부터/],
  ['열다섯 건 중(→ 현장 발언 대장 17건 중 13건)', /열다섯\s*건\s*중/],
  ['누구나 상각(→ 상각은 관리자만 한다)', /누구나\s*(?:호출할\s*수\s*있는\s*)?상각|상각[^\n.|]{0,20}누구나/],
  ['업체 신고로 닫은 첫 거래(→ 금고 상환이나 심사 담당 두 사람의 은행 입금 확인 서명으로 닫힌 거래만 센다)', /신고해\s*닫/],
  ['검토 중(→ 검토를 맡은 곳이 없다)', /검토\s*중/],
  // 4회차 판정에서 더한 것
  ['회신 없음 문장(→ 세 곳 중 한 곳은 회신했지만 인용하지 않는다)', /문의 3건[^.]*회신(이)? ?없/],
  ['선주가 전액 상환(→ 매입 금융회사가 송금인을 맞춘 뒤 금고에 상환)', /선주가 전액 상환/],
  ['지운 옛 실행 기록(→ 최신 runs/local-*.json)', /18-45-25-396Z/],
  ['1단위 상환(→ 상환은 관리자만, Unauthorized)', /1단위 상환/],
  // 5회차 판정에서 더한 것
  ['지급처를 첫 통지 때 한 번 확인한다는 말(→ 매입 묶음마다 확정일자 있는 양도 통지. 지급 계좌는 바꾸지 않는 것이 기본)', /지급처는 첫 통지/],
  ['"등급 있는 대형"(→ 신용등급이 확인된 대형 채무자. "등급"은 프로그램의 A~D에만 쓴다)', /(?<!신용)등급 있는 대형/],
  ['"하루 남짓·하루 만에"(→ 하루 안팎. 체류 중앙값 20시간)', /하루 남짓|하루 만에/],
  ['옛 실행 기록 08-42(→ 최신 runs/local-*.json. 옛 기록은 남아 있지만 인용하지 않는다)', /08-42-45-977Z/],
  // 6회차 코드 검토에서 더한 것
  ['후순위의 "알려진 경계(고치지 않음)"(→ 6회차 G3·G4로 막았다. 마지막 지분은 장부 값이 남은 동안 다 태우지 못한다, LastSharesHoldRecovery)', /알려진\s*경계[^\n]{0,120}고치지\s*않|지분\s*없이\s*남고,?\s*회수되면/],
  ['지운 오류 MintFreezeAuthority(→ 동결 권한은 운영 전제로 받는다. 멈춤 등 다섯 확장만 MintExtensionNotAllowed)', /MintFreezeAuthority/],
  ['AI 코드 검토 두 번(→ 세 번. 6회차가 셋째다)', /검토자가\s*두\s*번\s*코드/],
];

// 옛 말을 따옴표 안에서 인용하며 쓰지 말라고 적은 줄인지
const BAN_NOTE = /쓰지\s*않|하지\s*않는\s*말|지웠다|→/;
const quoted = (line, idx) => {
  const before = line.slice(0, idx);
  const straight = (before.match(/"/g) ?? []).length % 2 === 1;
  const curly = before.lastIndexOf('“') > before.lastIndexOf('”');
  return straight || curly;
};

// docs/plan.md(기획서 사본)는 docs/*.md에 들어 있으면 함께 보고, 없으면 건너뛴다. 옛 판 보관본은 뺀다.
const docs = readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md') && f !== 'plan-internal.md').map((f) => `docs/${f}`);
const listDir = (dir, ext) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`) : []);
const CODE = [...listDir(`${prog}/src`, '.rs'), ...listDir(`${prog}/tests`, '.rs'), ...listDir('tools', '.py')];
const FILES = ['README.md', ...docs, ...(docs.includes('docs/plan.md') ? [] : ['docs/plan.md']), 'web/template.html', ...CODE];
const problems = [];
const deferred = [];
for (const f of FILES) {
  if (!existsSync(join(ROOT, f))) continue;
  const isCode = CODE.includes(f);
  const lines = read(f).split('\n');
  lines.forEach((line, i) => {
    if (/<!--\s*check:skip\s*-->|(?:\/\/|#)\s*check:skip/.test(line)) return;
    for (const [name, re, want] of isCode ? [] : [...RULES, ...RUN_RULES(runSummary(namedRun(line)))]) {
      const wants = Array.isArray(want) ? want : [want];
      for (const m of line.matchAll(re)) {
        const got = wants.map((_, k) => Number(m[k + 1]));
        if (!got.some((g, k) => g !== wants[k])) continue;
        const msg = `${f}:${i + 1} ${name}: 문서 ${got.join(', ')}, 실제 ${wants.join(', ')}  | ${line.trim().slice(0, 90)}`;
        const d = DEFER.find(([df, dn]) => df === f && dn === name);
        if (d) deferred.push([d, msg]);
        else problems.push(msg);
      }
    }
    for (const [name, re] of STALE) {
      const m = re.exec(line);
      if (!m) continue;
      if (BAN_NOTE.test(line) && quoted(line, m.index)) continue;
      problems.push(`${f}:${i + 1} 옛 주장(${name})  | ${line.trim().slice(0, 90)}`);
    }
  });
}

// 3. README와 데모 화면의 "흐름 한 번에 약 X SOL"은 최신 실행 기록의 solSpent(소수 둘째 자리)와 같아야 한다.
//    두 파일에 이 표현이 없어도 어긋난 것으로 센다.
const SOL_RE = /흐름\s*한\s*번[^0-9\n]{0,20}약\s*([0-9]+(?:\.[0-9]+)?)\s*SOL/g;
for (const f of ['README.md', 'web/template.html']) {
  if (!existsSync(join(ROOT, f))) continue;
  let seen = 0;
  read(f).split('\n').forEach((line, i) => {
    for (const m of line.matchAll(SOL_RE)) {
      seen++;
      if (m[1] !== solPerFlow) problems.push(`${f}:${i + 1} 흐름 한 번의 SOL: 문서 ${m[1]}, 실제 ${solPerFlow}(${runs[runs.length - 1]}의 solSpent)  | ${line.trim().slice(0, 90)}`);
    }
  });
  if (!seen) problems.push(`${f} 흐름 한 번의 SOL: "흐름 한 번에 약 X SOL" 표현이 없다(실제 ${solPerFlow})`);
}

console.log('실제 값:', truth);
if (deferred.length) {
  console.log(`\n미룬 어긋남 ${deferred.length}개(실패로 세지 않는다)`);
  deferred.forEach(([[, , why], msg]) => console.log(`  ${msg}\n    이유: ${why}`));
}
const unused = DEFER.filter((d) => !deferred.some(([x]) => x === d));
unused.forEach(([df, dn]) => console.log(`\n미룬 항목이 더는 필요 없다(DEFER에서 지울 것): ${df} ${dn}`));
if (problems.length) {
  console.log(`\n어긋난 곳 ${problems.length}개`);
  problems.forEach((p) => console.log('  ' + p));
  process.exit(1);
}
console.log('\n문서와 코드가 맞는다.');
