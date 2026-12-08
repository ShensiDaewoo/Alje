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
// 대상: README.md, docs/*.md(옛 판 보관본 docs/plan-internal.md는 뺀다), web/template.html, app/README.md(4번).
//       기획서 사본 docs/plan.md가 있으면 그것도 본다.
//       코드 주석도 옛 말을 되풀이하지 않게 programs/hangjeok/src/*.rs, programs/hangjeok/tests/*.rs, tools/*.py에서는
//       2번(옛 주장)만 검사한다(코드의 숫자는 문서의 개수 표현이 아니다). 앱 화면 코드(app/web/src, app/server/src)도 같다(4번).
// 4. 앱: app/README.md와 docs/app-design.md는 개수(1번의 프로그램 개수. 실행 기록의 거래 수는 앱 문서와 상관없어 빼고 보는데,
//    docs/app-design.md는 docs/라 원래대로 다 본다)와 2번을 본다. 앱 화면 문구(app/web/src, 화면에 나가는 서버 문구 app/server/src)는
//    2번만 본다. 여기에 더해 앱·데모 화면에서 쓰지 않는 말(UI_BANNED, 부록_하지않는말에서 기계로 볼 수 있는 것)을
//    app/README.md, docs/app-design.md, 앱 화면 코드, web/template.html에서 본다. 같은 줄이 "설계"라고 밝히면 넘어가는 규칙이 있다.
// 5. 사업성·모의 숫자: 스크립트가 만든 JSON(sim/results/unit_economics.json, pilot_v6_firstyear.json, stop_triggers.json)의 글이
//    기획서 사본(docs/plan.md)의 그 절에 그대로 있어야 한다(기획서의 숫자를 스크립트가 다시 셈한 값). JSON이 낡았는지는 CI가
//    스크립트를 다시 돌려 git diff로 본다.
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
// 도구 시험: tools/test_tools.py(지문·제재·양식 7·대조 등), tools/test_bundles.py(체인 밖 묶음 도구), tools/test_sources.py(공개 원천 대역·경보·PORT-MIS 실시간 어댑터)
const toolTests = ['tools/test_tools.py', 'tools/test_bundles.py', 'tools/test_sources.py'].filter((f) => existsSync(join(ROOT, f))).reduce((n, f) => n + (read(f).match(/def test_/g) ?? []).length, 0);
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

// 미룬 것: [파일, 규칙 이름(앞부분만 적어도 된다), 이유]. 이 검사를 고치는 쪽이 손댈 수 없는 문서의 어긋남만 둔다
const DEFER = [];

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
  // 7회차 S3: 자리 0의 대조 스크립트(tools/portcall_match.py)와 체인 밖 경보 셋이 생겼다
  ['대조 스크립트가 없다·설계라는 옛 문장(→ 대조 스크립트가 공개 입항 기록에서 후보와 이유를 찾고, 서명은 운영자가 한다)', /자동\s*대조\s*(?:스크립트|코드)(?:는|를)?\s*(?:설계|없다|만들지)|자리 0의 (?:공개 입항 기록 )?자동 대조 스크립트/],
  ['체인 밖 경보 셋이 설계라는 옛 문장(→ 앱 서버에 체인 밖으로 있다. 선석 경보는 합성 선석 표 위에서만)', /자기 채권 경보는 체인 밖에서 만든다\(설계\)|채무자 단위 경보\([^)]*\)도 설계다|경보를 선석 배정 단계로 당기는 것은 설계/],
  ['고정 선순위 배분 모형을 첫해 조건으로 돌리지 않았다는 옛 문장(→ pilot_v6.md 4-2절)', /첫해 조건으로 다시 돌리지 않아/],
  // 2026-12-08 개발망 배포(프로그램만, v3 빌드, runs/devnet-deploy-2026-12-08.txt)
  ['개발망 배포가 없다는 옛 문장(→ 개발망에는 프로그램만 올렸고 그 프로그램에 거래는 아직 보내지 않았다)', /개발망\s*배포(?:는|가)\s*아직\s*없|개발망(?:\(devnet\))?에는\s*(?:\*\*)?\s*아직\s*배포하지\s*못|개발망에는\s*올리지\s*않았|개발망\s*배포\s*없이\s*제출/],
  ['개발망이 SBPF v0을 받는다는 옛 문장(→ SIMD-0500이 켜져 있어 v3로 굽는다)', /개발망은\s*SBPF\s*v0을\s*받/],
  // 7회차 P1(추가 설정)에서 더한 것: 구현한 것을 설계라고 적은 말
  ['입금 확인의 은행 입금일 칸은 설계(→ attest_paid_on 으로 구현, 7회차)', /은행\s*입금일\s*칸[^.\n]{0,15}설계/],
  ['자리 고정은 설계(→ 추가 설정 doc_attestor_mask 로 구현, 7회차)', /자리\s*고정[^.\n(]{0,8}설계/],
  ['업체의 감액 동의 서명은 설계(→ consent_settle_short 로 구현, 7회차)', /감액\s*동의\s*서명[^.\n(]{0,20}설계/],
  // 7회차 P2(심사 칸)에서 더한 것
  ['금융 미사용 표시는 설계(→ mark_no_finance 로 구현, 7회차 P2)', /금융\s*미사용\s*표시[^.\n(]{0,6}설계/],
  ['승인 철회·질문별 서명·매입 승인 명령은 설계(→ 추가 설정으로 구현, 7회차 P2)', /(?:승인\s*철회|질문별\s*(?:대조\s*)?서명|매입\s*승인\s*명령)[^.\n(|]{0,30}(?:은|는)\s*설계/],
  ['초기화 권한 검사는 설계(→ 업그레이드 권한자만 초기화, 7회차 G-015)', /업그레이드\s*권한자에게만\s*여는\s*검사는\s*설계/],
  // 7회차 P3(돈의 길)에서 더한 것
  ['되사기 대금 명령은 설계·없다(→ receive_buyback 으로 구현, 7회차 P3)', /되사기\s*대금[^.\n]{0,25}명령(?:은\s*설계|은\s*없|이\s*없)|프로그램에는\s*업체가\s*되사는\s*경로가\s*없/],
  ['업체 부채 계정은 설계(→ 추가 설정 debt_offset 으로 구현, 7회차 P3)', /업체\s*부채\s*계정[^.\n|]{0,40}(?:은|는|이다)\s*설계/],
  ['유보금 상한은 설계·없다(→ 추가 설정 supplier_hold_cap_bps 로 구현, 7회차 P3)', /유보금\s*상한[^.\n(]{0,8}(?:설계|은\s*없다)/],
  ['수수료 금고 인출은 관리자도 못 한다·명령이 없다(→ withdraw_fees, 7회차 P3)', /(?<!["“])수수료\s*(?:금고\s*)?인출[^.\n"”]{0,12}(?:관리자도\s*못|명령이\s*없)/],
  ['상각 뒤 회수 명령이 없다·설계(→ recover_written_off, 7회차 P3)', /상각\s*뒤\s*회수[^.\n]{0,8}(?:명령이\s*없|명령은?\s*설계)/],
  // 7회차 P4(한도·멈춤·수익)에서 더한 것
  ['쌍별 약정 한도는 설계(→ 추가 설정 pair_limit_required·set_pair_limit, 7회차 P4 G-019)', /쌍별\s*약정\s*한도(?:은|는)\s*설계/],
  ['새 매입 멈춤은 관리자 멈춤만(→ check_stop·clear_stop, 7회차 P4 G-021)', /프로그램은\s*관리자\s*멈춤만/],
  ['상환 직전 예치는 안 고침(→ 추가 설정 income_unlock_secs, 7회차 P4 G-024)', /상환\s*직전\s*예치\(6회차\s*G2\)\s*\|\s*안\s*고침|고치지\s*않았다\(수익을\s*기간에/],
  ['상위 5개·대형 채무자 한도는 검사하지 않는다(→ 추가 설정 top5_bps·large_cap_bps, 7회차 P4 G-020)', /(?:상위\s*5개[^.\n]{0,15}한도|대형\s*채무자\s*한도)[^.\n]{0,25}검사하지\s*않는다/],
];

// 앱·데모 화면과 앱 문서에서 쓰지 않는 말(부록_하지않는말 중 기계로 볼 수 있는 것): [이름, 정규식, 이 말이 있으면 넘어가는 줄(없으면 null)]
const UI_BANNED = [
  ['"검증 완료"(하지 않는 말 25 → 일곱 질문 가운데 어느 것에 어느 서류로 답했고 어느 칸이 미확인인지)', /검증\s*완료/, null],
  ['"연동"(하지 않는 말 36 → 공개된 방향이 맞닿을 뿐이고 어느 기관과도 협의하지 않았다. 앱은 CSV 파일을 받는다)', /연동(?!\s*(?:아님|이\s*아니|하지\s*않|은\s*없|되지\s*않|은\s*하지))/, null],
  ['자동 대조·자동 일치(하지 않는 말 87·119 → 운영자가 맞춰 본 뒤 서명한다, 송장번호로 맞춤. 자동 대조는 설계)', /자동\s*(?:으로\s*)?(?:대조|일치|맞춤)(?![^.\n]{0,12}설계)/, null],
  ['자동 대사(하지 않는 말 119 → 은행 내역 자동 대사는 설계)', /자동\s*대사(?![^.\n]{0,12}설계)/, null],
  ['"독립 확인"(하지 않는 말 66 → 매입 금융회사 안의 두 사람 확인 기록)', /독립\s*(?:된\s*)?(?:확인|검증)(?!\S*\s*(?:도|이|은|는)?\s*아[니닙])/, null],
  ['"관리자 키는 운영자가 쥔다"(하지 않는 말 70 → 관리자 키는 매입 금융회사가 쥔다)', /관리자\s*키(?:는|를)\s*운영자/, null],
  ['"운영자가 고른다"(매입 결정은 매입 금융회사가 한다)', /운영자가\s*고른다/, null],
  ['"CI가 돈다"(하지 않는 말 131 → CI 설정은 있으나 원격 저장소가 없어 돈 적이 없다)', /CI(?:가|로)\s*(?:돈다|돌았|확인했)/, null],
  ['지갑 서명을 지금 일처럼(하지 않는 말 133 → 서버가 역할별 시험 키로 서명한다. 지갑 서명은 설계)', /(?:지갑으로|자기\s*키로)\s*서명(?:한다|합니다)/, /설계|kind="design"/],
  ['"④는 빈칸"(하지 않는 말 102 → ④는 칸이 없어 늘 미확인)', /④는\s*빈칸/, null],
  ['"체인 기록에서 읽어 보인다"(데모 화면에 대해, 하지 않는 말 100)', /체인\s*기록에서\s*읽어\s*보인다/, null],
  ['"세계 최초"·"국내 최초"(하지 않는 말 1)', /세계\s*최초|국내\s*최초/, null],
  ['"토큰증권을 발행합니다"(하지 않는 말 27)', /토큰증권을\s*발행합니다/, null],
  ['선장 휴대전화 서명을 지금 일처럼(하지 않는 말 29)', /선장이\s*휴대(?:전화|폰)로\s*서명(?:한다|합니다)/, /설계|kind="design"/],
  ['"USDC를 그대로 쓴다"(하지 않는 말 134 → 시험용 달러 토큰)', /USDC를\s*그대로|USDC로\s*돌려\s*봤/, null],
  ['"연체는 늦게 낸 회사에만 남는다"(하지 않는 말 108 → 그 회사와 그 배에 남는다)', /늦게\s*낸\s*회사에만/, null],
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
// 하위 폴더까지 늘어놓는다(앱 화면 코드)
const walk = (dir, re) => {
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(`${dir}/${d.name}`, re) : re.test(d.name) && !/\.generated\./.test(d.name) ? [`${dir}/${d.name}`] : []);
};
const APP_UI = [...walk('app/web/src', /\.(tsx?|css)$/), ...walk('app/server/src', /\.ts$/)];
const APP_DOCS = ['app/README.md', 'docs/app-design.md'];
const CODE = [...listDir(`${prog}/src`, '.rs'), ...listDir(`${prog}/tests`, '.rs'), ...listDir('tools', '.py'), ...APP_UI];
const FILES = ['README.md', ...docs, ...(docs.includes('docs/plan.md') ? [] : ['docs/plan.md']), 'web/template.html', 'app/README.md', ...CODE];
// 앱·데모 화면에서 쓰지 않는 말을 보는 파일
const UI_FILES = new Set([...APP_DOCS, ...APP_UI, 'web/template.html']);
const problems = [];
const deferred = [];
// 어긋남 하나를 적는다. DEFER에 [파일, 규칙 이름]이 있으면 미룬 것으로 센다
const report = (f, name, msg) => {
  const d = DEFER.find(([df, dn]) => df === f && name.startsWith(dn));
  if (d) deferred.push([d, msg]);
  else problems.push(msg);
};
for (const f of FILES) {
  if (!existsSync(join(ROOT, f))) continue;
  const isCode = CODE.includes(f);
  const isUi = UI_FILES.has(f);
  // 앱 문서(app/README.md)는 프로그램 개수만 본다. 실행 기록의 거래 수는 앱 문서와 상관없다(docs/app-design.md는 docs/라 다 본다)
  const numberRules = isCode ? [] : f === 'app/README.md' ? () => RULES : (line) => [...RULES, ...RUN_RULES(runSummary(namedRun(line)))];
  const lines = read(f).split('\n');
  lines.forEach((line, i) => {
    if (/<!--\s*check:skip\s*-->|(?:\/\/|#|\/\*)\s*check:skip/.test(line)) return;
    for (const [name, re, want] of isCode ? [] : numberRules(line)) {
      const wants = Array.isArray(want) ? want : [want];
      for (const m of line.matchAll(re)) {
        const got = wants.map((_, k) => Number(m[k + 1]));
        if (!got.some((g, k) => g !== wants[k])) continue;
        report(f, name, `${f}:${i + 1} ${name}: 문서 ${got.join(', ')}, 실제 ${wants.join(', ')}  | ${line.trim().slice(0, 90)}`);
      }
    }
    for (const [name, re] of STALE) {
      const m = re.exec(line);
      if (!m) continue;
      if (BAN_NOTE.test(line) && quoted(line, m.index)) continue;
      report(f, name, `${f}:${i + 1} 옛 주장(${name})  | ${line.trim().slice(0, 90)}`);
    }
    for (const [name, re, unless] of isUi ? UI_BANNED : []) {
      const m = re.exec(line);
      if (!m || (unless && unless.test(line))) continue;
      if (BAN_NOTE.test(line) && quoted(line, m.index)) continue;
      report(f, name, `${f}:${i + 1} 화면에서 쓰지 않는 말(${name})  | ${line.trim().slice(0, 90)}`);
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

// 5. 사업성·모의 숫자: 스크립트가 셈한 글이 기획서 사본의 그 절에 있어야 한다
const SIM_JSON = [
  ['sim/results/unit_economics.json', 'python3 sim/unit_economics.py', '사업성 숫자'],
  ['sim/results/pilot_v6_firstyear.json', 'python3 sim/pilot_v6.py', '모의 숫자'],
  ['sim/results/stop_triggers.json', 'python3 sim/stop_triggers.py', '모의 숫자'],
];
const UE = SIM_JSON[0][0];
let ueRows = 0;
if (existsSync(join(ROOT, UE)) && existsSync(join(ROOT, 'docs/plan.md'))) {
  const plan = read('docs/plan.md').split('\n');
  const heads = plan.map((l, i) => [i, /^#{2,3}\s+(\d+(?:\.\d+)?)\s/.exec(l)]).filter(([, m]) => m).map(([i, m]) => [i, m[1]]);
  const range = (sec) => {
    const k = heads.findIndex(([, n]) => n === sec);
    return k < 0 ? [0, 0] : [heads[k][0], k + 1 < heads.length ? heads[k + 1][0] : plan.length];
  };
  for (const [file, cmd, kind] of SIM_JSON) {
    if (!existsSync(join(ROOT, file))) { problems.push(`${file}가 없다. ${cmd}로 만든다`); continue; }
    for (const row of JSON.parse(read(file)).rows) {
      ueRows++;
      const [a, b] = range(row.section);
      if (!plan.slice(a, b).some((l) => l.includes(row.text)))
        report('docs/plan.md', kind, `docs/plan.md ${row.section}절 ${kind}(${row.what}): 스크립트가 셈한 글 「${row.text}」이 그 절에 없다(${file}, ${cmd})`);
    }
  }
} else problems.push(`${UE}가 없다. python3 sim/unit_economics.py로 만든다`);
truth.unitEconomicsRows = ueRows;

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
