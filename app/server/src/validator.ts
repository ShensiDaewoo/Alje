// 로컬 검증기 관리: 프로그램 바이트코드(.so)를 소스보다 낡았으면 다시 굽고, solana-test-validator 를 띄우고, 뜰 때까지 기다린다.
// 이미 떠 있는 검증기에 붙는 경우(HJ_RPC)에는 아무것도 띄우지 않는다.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { Connection } from '@solana/web3.js';
import { PROGRAM_ID, registry as reg } from '@hangjeok/lib';
import { REPO_ROOT, type AppConfig } from './config.ts';
import { Keys } from './keys.ts';

export type Log = (msg: string) => void;
const PROGRAM_DIR = join(REPO_ROOT, 'programs', 'hangjeok');

export type ProgramSo = { path: string; sha256: string; built: boolean; stale: boolean; note?: string };

function newestSourceMtime(): number {
  const files = [join(PROGRAM_DIR, 'Cargo.toml'), ...readdirSync(join(PROGRAM_DIR, 'src')).map((f) => join(PROGRAM_DIR, 'src', f))];
  return Math.max(...files.filter(existsSync).map((f) => statSync(f).mtimeMs));
}

function envWithSolana(cfg: AppConfig): NodeJS.ProcessEnv {
  const extra = [cfg.solanaBin, join(process.env.HOME ?? '/root', '.cargo', 'bin')].filter(Boolean).join(':');
  return { ...process.env, PATH: `${extra}:${process.env.PATH ?? ''}` };
}

const sha256File = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

/**
 * 프로그램 .so 를 준비한다. app/.data/sbf/hangjeok.so 가 없거나 programs/hangjeok 소스보다 낡았으면 cargo build-sbf --arch v3 로 다시 굽는다.
 * 굽기가 실패하면(다른 작업자가 소스를 고치는 중 등) 있던 .so 를 쓰고, 그것도 없으면 target/deploy/hangjeok.so 를 쓴다.
 * HJ_SKIP_BUILD=1 이면 굽지 않는다.
 */
export function ensureProgramSo(cfg: AppConfig, log: Log): ProgramSo {
  const out = join(cfg.sbfDir, 'hangjeok.so');
  const fallback = join(REPO_ROOT, 'target', 'deploy', 'hangjeok.so');
  mkdirSync(cfg.sbfDir, { recursive: true });
  const haveOut = existsSync(out);
  const stale = !haveOut || statSync(out).mtimeMs < newestSourceMtime();
  if (!stale) return { path: out, sha256: sha256File(out), built: false, stale: false };
  if (process.env.HJ_SKIP_BUILD === '1') {
    const p = haveOut ? out : fallback;
    if (!existsSync(p)) throw new Error(`프로그램 .so 가 없다(${out}). HJ_SKIP_BUILD 를 빼고 다시 실행하세요`);
    return { path: p, sha256: sha256File(p), built: false, stale: true, note: '소스보다 낡은 .so 를 쓴다(HJ_SKIP_BUILD=1)' };
  }
  log(`프로그램 굽는 중(cargo build-sbf --arch v3) → ${out}`);
  const logPath = join(cfg.sbfDir, 'build.log');
  const fd = openSync(logPath, 'w');
  const r = spawnSync('cargo', ['build-sbf', '--arch', 'v3', '--manifest-path', join(PROGRAM_DIR, 'Cargo.toml'), '--sbf-out-dir', cfg.sbfDir], {
    cwd: REPO_ROOT, env: envWithSolana(cfg), stdio: ['ignore', fd, fd], timeout: 20 * 60_000,
  });
  closeSync(fd);
  if (r.status === 0 && existsSync(out)) {
    log('프로그램 굽기 끝');
    return { path: out, sha256: sha256File(out), built: true, stale: false };
  }
  const p = haveOut ? out : existsSync(fallback) ? fallback : null;
  if (!p) throw new Error(`프로그램 굽기 실패, 쓸 .so 도 없다. 기록: ${logPath}`);
  log(`프로그램 굽기 실패(기록: ${logPath}). 있던 .so 를 쓴다: ${p}`);
  return { path: p, sha256: sha256File(p), built: false, stale: true, note: `굽기 실패. 기록: ${logPath}` };
}

const REGISTRY_DIR = join(REPO_ROOT, 'programs', 'registry');

/**
 * 공용 등록부(설계 시연) .so 를 준비한다. 알제과 같은 규칙으로 app/.data/sbf/registry.so 가 없거나 낡았으면 굽는다.
 * 굽지 못하면 target/deploy 나 target/sbpfv3-solana-solana/release 의 것을 쓰고, 그것도 없으면 등록부 없이 뜬다(null).
 * 등록부는 알제과 이어져 있지 않다. 화면의 "공용 등록부" 시연에만 쓴다.
 */
export function ensureRegistrySo(cfg: AppConfig, log: Log): ProgramSo | null {
  const out = join(cfg.sbfDir, 'registry.so');
  const fallbacks = [join(REPO_ROOT, 'target', 'deploy', 'registry.so'), join(REPO_ROOT, 'target', 'sbpfv3-solana-solana', 'release', 'registry.so')];
  const fallback = () => fallbacks.find(existsSync) ?? null;
  if (!existsSync(join(REGISTRY_DIR, 'src', 'lib.rs'))) return null;
  const srcFiles = [join(REGISTRY_DIR, 'Cargo.toml'), ...readdirSync(join(REGISTRY_DIR, 'src')).map((f) => join(REGISTRY_DIR, 'src', f))];
  const newest = Math.max(...srcFiles.filter(existsSync).map((f) => statSync(f).mtimeMs));
  const haveOut = existsSync(out);
  if (haveOut && statSync(out).mtimeMs >= newest) return { path: out, sha256: sha256File(out), built: false, stale: false };
  if (process.env.HJ_SKIP_BUILD === '1') {
    const p = haveOut ? out : fallback();
    if (!p) { log('등록부 .so 가 없어 등록부 없이 띄운다(HJ_SKIP_BUILD=1). 화면의 공용 등록부 시연은 막힌다'); return null; }
    return { path: p, sha256: sha256File(p), built: false, stale: p === out, note: '소스보다 낡았을 수 있는 .so(HJ_SKIP_BUILD=1)' };
  }
  log(`공용 등록부 굽는 중(cargo build-sbf --arch v3) → ${out}`);
  const logPath = join(cfg.sbfDir, 'registry-build.log');
  const fd = openSync(logPath, 'w');
  const r = spawnSync('cargo', ['build-sbf', '--arch', 'v3', '--manifest-path', join(REGISTRY_DIR, 'Cargo.toml'), '--sbf-out-dir', cfg.sbfDir], {
    cwd: REPO_ROOT, env: envWithSolana(cfg), stdio: ['ignore', fd, fd], timeout: 20 * 60_000,
  });
  closeSync(fd);
  if (r.status === 0 && existsSync(out)) return { path: out, sha256: sha256File(out), built: true, stale: false };
  const p = haveOut ? out : fallback();
  log(`등록부 굽기 실패(기록: ${logPath}). ${p ? `있던 .so 를 쓴다: ${p}` : '등록부 없이 띄운다'}`);
  return p ? { path: p, sha256: sha256File(p), built: false, stale: true, note: `굽기 실패. 기록: ${logPath}` } : null;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function cmdline(pid: number): string {
  try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '); } catch { return ''; }
}

async function waitDead(pid: number, ms: number) {
  const until = Date.now() + ms;
  while (alive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
}

/** 이 데이터 폴더의 원장을 쓰던 검증기가 남아 있으면 끈다(앞선 실행이 비정상 종료한 경우) */
export async function killStale(cfg: AppConfig, log: Log) {
  const pidFile = join(cfg.dataDir, 'validator.pid');
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, 'utf8').trim());
  if (pid && alive(pid) && cmdline(pid).includes(join(cfg.dataDir, 'ledger'))) {
    log(`남아 있던 검증기(pid ${pid})를 끈다`);
    process.kill(pid, 'SIGTERM');
    await waitDead(pid, 10_000);
    if (alive(pid)) process.kill(pid, 'SIGKILL');
    await waitDead(pid, 5_000);
  }
  rmSync(pidFile, { force: true });
}

async function rpcUp(url: string): Promise<boolean> {
  try {
    const c = new Connection(url, 'confirmed');
    await c.getVersion();
    return true;
  } catch { return false; }
}

export type ValidatorHandle = {
  managed: boolean;
  rpcUrl: string;
  program: ProgramSo | null;
  /** 공용 등록부(설계 시연) .so. 없으면 등록부 없이 뜬다 */
  registry?: ProgramSo | null;
  /** 원장의 프로그램이 지금 .so 와 다르다(원장을 새로 시작해야 한다) */
  programStale: boolean;
  /** 이번 시작에서 원장을 새로 만들었다 */
  fresh: boolean;
  stop: () => Promise<void>;
};

/** 검증기를 띄운다. reset=true 면 원장을 지우고 새로 시작한다 */
export async function startValidator(cfg: AppConfig, log: Log, opts: { reset?: boolean } = {}): Promise<ValidatorHandle> {
  if (cfg.attach) {
    if (!(await rpcUp(cfg.rpcUrl))) throw new Error(`HJ_RPC=${cfg.rpcUrl} 에 닿지 않는다`);
    log(`이미 떠 있는 검증기에 붙는다: ${cfg.rpcUrl}`);
    return { managed: false, rpcUrl: cfg.rpcUrl, program: null, registry: null, programStale: false, fresh: false, stop: async () => {} };
  }
  if (!cfg.solanaBin) throw new Error('solana-test-validator 를 찾지 못했다. SOLANA_BIN 에 Solana CLI 의 bin 폴더를 주세요');
  const program = ensureProgramSo(cfg, log);
  const registrySo = ensureRegistrySo(cfg, log);
  // 원장 표시: 알제 .so 의 해시(등록부를 올렸으면 그 해시도). 바뀌면 원장을 새로 시작한다(올린 프로그램은 원장 처음에만 들어간다)
  // 알제은 업그레이드 로더로 올리고 업그레이드 권한을 관리자 시험 키에 둔다. 초기화는 업그레이드 권한자만 한다(G-015).
  // 권한이 바뀌면(데이터 폴더의 관리자 키가 다르면) 원장도 새로 시작한다
  const upgradeAuthority = new Keys(cfg.dataDir).admin.publicKey.toBase58();
  const ledgerMark = `${registrySo ? `${program.sha256}+registry:${registrySo.sha256}` : program.sha256}+upgradeable:${upgradeAuthority}`;
  mkdirSync(cfg.dataDir, { recursive: true });
  await killStale(cfg, log);
  if (await rpcUp(cfg.rpcUrl)) {
    throw new Error(`${cfg.rpcUrl} 에 다른 검증기가 이미 떠 있다. 끄거나 HJ_RPC=${cfg.rpcUrl} 로 붙으세요`);
  }
  const ledger = join(cfg.dataDir, 'ledger');
  const marker = join(cfg.dataDir, 'ledger.program.sha256');
  let reset = Boolean(opts.reset) || !existsSync(join(ledger, 'genesis.bin'));
  let programStale = false;
  if (!reset) {
    const was = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : '';
    if (was !== ledgerMark) {
      if (process.env.HJ_KEEP_LEDGER === '1') {
        programStale = true;
        log('원장의 프로그램이 지금 .so 와 다르다(HJ_KEEP_LEDGER=1 이라 그대로 쓴다). npm run reset 으로 새로 시작하세요');
      } else {
        log('프로그램이 바뀌었다. 원장을 새로 시작한다(합성 자료는 다시 넣는다)');
        reset = true;
      }
    }
  }
  if (reset) rmSync(ledger, { recursive: true, force: true });
  const p = cfg.ports;
  const args = [
    '--ledger', ledger, '--bind-address', '127.0.0.1', '--rpc-port', String(p.rpc), '--faucet-port', String(p.faucet),
    '--gossip-port', String(p.gossip), '--dynamic-port-range', `${p.dyn[0]}-${p.dyn[1]}`,
    '--upgradeable-program', PROGRAM_ID.toBase58(), program.path, upgradeAuthority, '--quiet',
  ];
  if (registrySo) args.push('--bpf-program', reg.REGISTRY_PROGRAM_ID.toBase58(), registrySo.path);
  if (reset) args.push('--reset');
  const logFd = openSync(join(cfg.dataDir, 'validator.log'), 'a');
  const proc: ChildProcess = spawn(join(cfg.solanaBin, 'solana-test-validator'), args, {
    cwd: cfg.dataDir, env: envWithSolana(cfg), stdio: ['ignore', logFd, logFd], detached: false,
  });
  closeSync(logFd);
  writeFileSync(join(cfg.dataDir, 'validator.pid'), String(proc.pid));
  let exited = false;
  proc.on('exit', () => { exited = true; });
  log(`검증기 시작(pid ${proc.pid}, rpc ${p.rpc}, 원장 ${reset ? '새로' : '이어서'})`);
  const until = Date.now() + 90_000;
  const conn = new Connection(cfg.rpcUrl, 'confirmed');
  for (;;) {
    if (exited) throw new Error(`검증기가 바로 꺼졌다. ${join(cfg.dataDir, 'validator.log')} 를 보세요`);
    if (Date.now() > until) { proc.kill('SIGKILL'); throw new Error('검증기가 90초 안에 뜨지 않았다'); }
    try {
      const info = await conn.getAccountInfo(PROGRAM_ID, 'confirmed');
      if (info?.executable) { await conn.getLatestBlockhash('confirmed'); break; }
    } catch { /* 아직 */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (reset) writeFileSync(marker, ledgerMark);
  const stop = async () => {
    if (exited || !proc.pid) return;
    proc.kill('SIGTERM');
    await waitDead(proc.pid, 10_000);
    if (alive(proc.pid)) proc.kill('SIGKILL');
    await waitDead(proc.pid, 5_000);
    rmSync(join(cfg.dataDir, 'validator.pid'), { force: true });
  };
  return { managed: true, rpcUrl: cfg.rpcUrl, program, registry: registrySo, programStale, fresh: reset, stop };
}
