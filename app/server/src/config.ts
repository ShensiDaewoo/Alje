// 서버 설정: 경로, 포트 묶음, 시연 배속. 환경 변수로 바꾼다.
//   HJ_PROFILE=dev|test|e2e    포트 묶음(기본 dev)
//   HJ_RPC=http://...           이미 떠 있는 검증기에 붙는다(검증기를 띄우지 않는다)
//   HJ_DATA_DIR=...             키·sqlite·파일·원장 폴더(기본 app/.data)
//   HJ_PORT=8787                HTTP 포트
//   HJ_SECONDS_PER_DAY=3        시연 배속(하루 = 몇 초). 초기화 때만 쓰인다
//   HJ_SEED_HISTORY=1           합성 과거 거래(등급을 A·B·C로 나누는 닫힌 채권)까지 넣는다
//   HJ_CONFIG_EXT='{"debtorKeyByFinancier":true}'  7회차 추가 설정(ConfigExt). 원장을 새로 만들 때만(풀 전에) 한 번 넣는다. 없으면 모두 꺼짐
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConfigExt } from '@hangjeok/lib';

export type Profile = 'dev' | 'test' | 'e2e';
export type Ports = { rpc: number; faucet: number; gossip: number; dyn: [number, number]; http: number };

// 다른 작업자의 검증기가 9899/9900/9901/9910~9960 을 쓴다. 기본 faucet 포트(9900)와 겹치지 않게 모두 정해 둔다.
export const PORTS: Record<Profile, Ports> = {
  dev: { rpc: 8899, faucet: 8990, gossip: 8001, dyn: [8002, 8040], http: 8787 },
  test: { rpc: 18899, faucet: 18990, gossip: 18001, dyn: [18002, 18040], http: 0 },
  e2e: { rpc: 28899, faucet: 28990, gossip: 28001, dyn: [28002, 28040], http: 28787 },
};

export const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_ROOT = resolve(SERVER_DIR, '..');
export const REPO_ROOT = resolve(APP_ROOT, '..');

export interface AppConfig {
  profile: Profile;
  ports: Ports;
  dataDir: string;
  rpcUrl: string;
  /** HJ_RPC 로 붙은 경우: 검증기를 띄우거나 지우지 않는다 */
  attach: boolean;
  httpPort: number;
  secondsPerDay: number;
  seedHistory: boolean;
  webDist: string;
  sbfDir: string;
  solanaBin: string | null;
  /** 7회차 추가 설정. null 이면 init_config_ext 를 부르지 않는다(모두 꺼짐, 지금까지와 같다) */
  ext: Partial<ConfigExt> | null;
}

export function findSolanaBin(): string | null {
  const cands = [process.env.SOLANA_BIN, '/root/solana-dl/solana-release/bin', join(process.env.HOME ?? '/root', '.local/share/solana/install/active_release/bin')];
  for (const c of cands) if (c && existsSync(join(c, 'solana-test-validator'))) return c;
  return null;
}

export function loadConfig(over: Partial<AppConfig> = {}): AppConfig {
  const profile = (over.profile ?? (process.env.HJ_PROFILE as Profile) ?? 'dev') as Profile;
  const ports = { ...PORTS[profile] };
  // HJ_PORT_BASE=31000 이면 rpc 31899, faucet 31990, gossip 31001, 동적 31002~31040, http 31787(여러 작업을 동시에 돌릴 때)
  const base = process.env.HJ_PORT_BASE ? Number(process.env.HJ_PORT_BASE) : null;
  if (base) Object.assign(ports, { rpc: base + 899, faucet: base + 990, gossip: base + 1, dyn: [base + 2, base + 40], http: base + 787 });
  if (process.env.HJ_RPC_PORT) ports.rpc = Number(process.env.HJ_RPC_PORT);
  const attach = Boolean(process.env.HJ_RPC) || Boolean(over.attach);
  const rpcUrl = over.rpcUrl ?? process.env.HJ_RPC ?? `http://127.0.0.1:${ports.rpc}`;
  return {
    profile,
    ports,
    dataDir: over.dataDir ?? process.env.HJ_DATA_DIR ?? join(APP_ROOT, '.data'),
    rpcUrl,
    attach,
    httpPort: over.httpPort ?? (process.env.HJ_PORT ? Number(process.env.HJ_PORT) : ports.http),
    secondsPerDay: over.secondsPerDay ?? Number(process.env.HJ_SECONDS_PER_DAY ?? 3),
    seedHistory: over.seedHistory ?? process.env.HJ_SEED_HISTORY !== '0',
    webDist: join(APP_ROOT, 'web', 'dist'),
    // 프로그램 바이트코드는 데이터 폴더와 상관없이 한 곳에 굽는다(시험 폴더마다 다시 굽지 않게)
    sbfDir: join(APP_ROOT, '.data', 'sbf'),
    solanaBin: findSolanaBin(),
    ext: process.env.HJ_CONFIG_EXT ? JSON.parse(process.env.HJ_CONFIG_EXT) as Partial<ConfigExt> : null,
    ...over,
  };
}
