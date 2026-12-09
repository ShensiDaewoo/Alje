#!/usr/bin/env node
// npm run e2e: 새 원장으로 검증기와 서버(e2e 포트 묶음)를 띄우고, 합성 자료가 다 들어갈 때까지 기다린 뒤,
// 화면 시험(e2e/tests)을 머리 없는 브라우저로 돌리고, 띄운 것을 모두 끈다. 시험이 하나라도 실패하면 0이 아닌 값으로 끝난다.
//
//   node e2e/run.mjs                       전부
//   node e2e/run.mjs 02                    이름에 02 가 든 시험 파일만
//   node e2e/run.mjs --no-build            화면을 다시 만들지 않는다(web/dist 그대로)
//   node e2e/run.mjs --keep                시험 뒤에도 서버를 띄워 둔다(Ctrl-C 로 끈다)
//   node e2e/run.mjs --reuse               이미 떠 있는 e2e 서버(28787)에 붙는다. 띄우거나 끄지 않는다
//
// 서버 API 는 준비를 기다릴 때(/api/health)만 부른다. 시험은 화면만 쓴다.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = resolve(APP, process.env.E2E_DATA_DIR ?? (process.env.HJ_PORT_BASE ? `.data/e2e-${process.env.HJ_PORT_BASE}` : '.data/e2e'));
const OUT = resolve(APP, process.env.E2E_OUT_DIR ?? '.data/e2e-out');
const PORT_BASE = process.env.HJ_PORT_BASE ? Number(process.env.HJ_PORT_BASE) : null;
const PORT = PORT_BASE ? PORT_BASE + 787 : 28787; // HJ_PROFILE=e2e 의 HTTP 포트(RPC 28899). HJ_PORT_BASE 를 주면 그 묶음
process.env.E2E_BASE = process.env.E2E_BASE ?? `http://127.0.0.1:${PORT}`;
const BASE = `http://127.0.0.1:${PORT}`;
const READY_TIMEOUT_S = Number(process.env.E2E_READY_TIMEOUT ?? 300);

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const filters = args.filter((a) => !a.startsWith('--'));
const t0 = Date.now();
const log = (m) => console.log(`[e2e ${((Date.now() - t0) / 1000).toFixed(0).padStart(3)}s] ${m}`);
const sec = (ms) => `${(ms / 1000).toFixed(1)}s`;

let server = null; // 띄운 서버(프로세스 묶음의 우두머리)
let tearingDown = false;

async function health() {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(3000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 지난번에 남은 검증기(같은 데이터 폴더)를 끈다 */
function killLeftoverValidator() {
  const pf = join(DATA, 'validator.pid');
  if (!existsSync(pf)) return;
  const pid = Number(readFileSync(pf, 'utf8').trim());
  if (pid && alive(pid)) { log(`지난번 검증기(pid ${pid})를 끈다`); try { process.kill(pid, 'SIGKILL'); } catch { /* 이미 꺼짐 */ } }
}

async function teardown() {
  if (tearingDown) return;
  tearingDown = true;
  if (server && server.exitCode === null && server.signalCode === null) {
    log('서버와 검증기를 끈다');
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* 이미 꺼짐 */ }
    const until = Date.now() + 20_000;
    while (Date.now() < until && server.exitCode === null && server.signalCode === null) await sleep(200);
    try { process.kill(-server.pid, 'SIGKILL'); } catch { /* 이미 꺼짐 */ }
  }
  killLeftoverValidator();
  for (let i = 0; i < 25 && (await health()); i++) await sleep(200);
}

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { cwd: APP, stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} 실패(코드 ${r.status})`);
}

async function boot() {
  if (await health()) throw new Error(`${BASE} 에 이미 서버가 떠 있습니다. 끄거나 --reuse 를 쓰세요.`);
  log('오류 표 만들기(npm run gen)');
  run('npm', ['run', '--silent', 'gen']);
  if (!flag('--no-build')) { log('화면 만들기(web/dist)'); run('npm', ['run', '--silent', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] }); }
  if (!existsSync(join(APP, 'web', 'dist', 'index.html'))) throw new Error('web/dist 가 없습니다. --no-build 를 빼고 다시 하세요.');
  killLeftoverValidator();
  rmSync(DATA, { recursive: true, force: true });
  mkdirSync(DATA, { recursive: true });
  const logFile = join(OUT, 'server.log');
  const fd = openSync(logFile, 'w');
  log(`새 원장으로 검증기와 서버를 띄운다(HJ_PROFILE=e2e, 데이터 ${DATA.replace(APP + '/', '')}, 기록 ${logFile.replace(APP + '/', '')})`);
  server = spawn(join(APP, 'node_modules', '.bin', 'tsx'), ['server/src/run.ts', 'start'], {
    cwd: APP, detached: true, stdio: ['ignore', fd, fd],
    env: { ...process.env, HJ_PROFILE: 'e2e', HJ_DATA_DIR: DATA, HJ_SEED_HISTORY: '0', HJ_SECONDS_PER_DAY: '3', HJ_PORT: String(PORT) },
  });
  server.on('exit', (c, s) => { if (!tearingDown) log(`서버가 먼저 꺼졌다(코드 ${c ?? s}). ${logFile} 를 보세요`); });
  const until = Date.now() + READY_TIMEOUT_S * 1000;
  let last = '';
  while (Date.now() < until) {
    if (server.exitCode !== null) throw new Error('서버가 준비 전에 꺼졌습니다');
    const h = await health();
    if (h?.seedError) throw new Error(`합성 자료 넣기 실패: ${h.seedError}`);
    if (h?.seeded) { log(`준비됨(체인 시각 ${h.chainTime}, 하루 = ${h.demo?.secondsPerDay}초)`); return; }
    const now = h ? `넣는 중: ${h.seeding ?? (h.validatorUp ? '초기화' : '검증기 기다림')}` : '서버 기다림';
    if (now !== last) { log(now); last = now; }
    await sleep(1000);
  }
  throw new Error(`${READY_TIMEOUT_S}초 안에 준비되지 않았습니다`);
}

function summary(timingsFile, testMs, bootMs) {
  const rows = existsSync(timingsFile) ? readFileSync(timingsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const suites = [...new Set(rows.map((r) => r.suite))];
  const lines = ['', '── 단계별 시간 ──'];
  for (const s of suites) {
    const rs = rows.filter((r) => r.suite === s);
    lines.push(`${s} (${sec(rs.reduce((a, r) => a + r.ms, 0))})`);
    for (const r of rs) lines.push(`  ${String(r.ms).padStart(6)}ms  ${r.step}`);
  }
  lines.push('── 합계 ──');
  if (bootMs !== null) lines.push(`  준비(화면 만들기·검증기·합성 자료)  ${sec(bootMs)}`);
  lines.push(`  시험                                ${sec(testMs)}`);
  lines.push(`  전체                                ${sec(Date.now() - t0)}`);
  const text = lines.join('\n');
  console.log(text);
  writeFileSync(join(OUT, 'summary.txt'), text + '\n');
}

async function main() {
  mkdirSync(join(OUT, 'fail'), { recursive: true });
  const timings = join(OUT, 'timings.jsonl');
  writeFileSync(timings, '');
  for (const f of readdirSync(join(OUT, 'fail'))) rmSync(join(OUT, 'fail', f), { force: true });

  let bootMs = null;
  if (flag('--reuse')) {
    const h = await health();
    if (!h?.seeded) throw new Error(`${BASE} 에 준비된 서버가 없습니다`);
    log(`떠 있는 서버에 붙는다(${BASE})`);
  } else {
    const b = Date.now();
    await boot();
    bootMs = Date.now() - b;
  }

  const dir = join(APP, 'e2e', 'tests');
  const files = readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).filter((f) => !filters.length || filters.some((x) => f.includes(x))).sort();
  if (!files.length) throw new Error('돌릴 시험 파일이 없습니다');
  log(`시험 ${files.length}개 파일: ${files.join(', ')}`);
  const nodePath = [process.env.NODE_PATH, '/usr/local/lib/node_modules_global', '/opt/node-tools/node_modules'].filter(Boolean).join(':');
  // 브라우저 위치: 환경 변수가 있으면 그것, 없고 /opt/pw-browsers 가 있으면 그곳, 둘 다 없으면 playwright 기본 위치(CI의 playwright install)
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH ?? (existsSync('/opt/pw-browsers') ? '/opt/pw-browsers' : null);
  const tt = Date.now();
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', ...files.map((f) => join(dir, f))], {
    cwd: APP, stdio: 'inherit',
    env: { ...process.env, E2E_BASE: BASE, E2E_TIMINGS: timings, E2E_FAIL_DIR: join(OUT, 'fail'), NODE_PATH: nodePath, ...(browsers ? { PLAYWRIGHT_BROWSERS_PATH: browsers } : {}) },
  });
  summary(timings, Date.now() - tt, bootMs);
  const code = r.status ?? 1;
  if (code !== 0) log(`실패. 실패한 화면: ${join(OUT, 'fail')}, 서버 기록: ${join(OUT, 'server.log')}`);
  else log('모두 통과');
  return code;
}

let code = 1;
const onSignal = async () => { await teardown(); process.exit(130); };
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);
try {
  code = await main();
} catch (e) {
  console.error(`[e2e] ${e instanceof Error ? e.message : e}`);
  appendFileSync(join(OUT, 'summary.txt'), `오류: ${e}\n`);
  code = 1;
}
if (flag('--keep') && !flag('--reuse') && server) {
  log(`서버를 띄워 둔다: ${BASE} (Ctrl-C 로 끈다)`);
} else {
  if (!flag('--reuse')) await teardown();
  process.exit(code);
}
