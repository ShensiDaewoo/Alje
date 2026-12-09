// app/ 의 npm 스크립트가 부르는 입구.
//   dev        검증기 + 초기화 + 합성 자료 + API(8787) + 화면(Vite 5173, app/web 에 dev 스크립트가 있으면)
//   start      검증기 + API, 만든 화면(app/web/dist)도 같은 포트에서 낸다
//   reset      원장·체인 밖 기록을 지운다(키는 남긴다). 다음 dev/start 가 새로 시작한다
//   seed       검증기를 띄워 초기화·합성 자료만 넣고 끈다
//   validator  검증기만 띄워 둔다(Ctrl-C 로 끈다)
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { APP_ROOT, loadConfig } from './config.ts';
import { killStale, startValidator } from './validator.ts';

const mode = process.argv[2] ?? 'dev';
const log = (m: string) => console.log(`[알제] ${m}`);
const cfg = loadConfig();

async function main() {
  if (mode === 'reset') {
    if (cfg.attach) throw new Error('HJ_RPC 로 붙은 검증기의 원장은 지우지 않는다');
    await killStale(cfg, log);
    for (const p of ['ledger', 'ledger.program.sha256', 'app.db', 'app.db-wal', 'app.db-shm', 'files', 'validator.log']) rmSync(join(cfg.dataDir, p), { recursive: true, force: true });
    log(`원장과 체인 밖 기록을 지웠다(${cfg.dataDir}). 키(keys/)는 남겼다. npm run dev 로 새로 시작하세요`);
    return;
  }
  if (mode === 'validator') {
    const v = await startValidator(cfg, log);
    log(`검증기가 떠 있다: ${cfg.rpcUrl} (Ctrl-C 로 끈다)`);
    const stop = async () => { await v.stop(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
    return;
  }
  const app = createApp(cfg, { log, serveWeb: mode === 'start' });
  const children: ChildProcess[] = [];
  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    log('끄는 중…');
    for (const c of children) c.kill('SIGTERM');
    await app.stop().catch((e) => log(`끄기 오류: ${e}`));
    process.exit(code);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  await app.start();
  if (mode === 'seed') {
    await app.ready;
    log(app.ctx.seedError ? `실패: ${app.ctx.seedError}` : '합성 자료를 넣었다');
    await stop(app.ctx.seedError ? 1 : 0);
    return;
  }
  if (mode === 'dev') {
    const webPkg = join(APP_ROOT, 'web', 'package.json');
    const hasDev = existsSync(webPkg) && Boolean(JSON.parse(readFileSync(webPkg, 'utf8')).scripts?.dev);
    if (hasDev && process.env.HJ_NO_WEB !== '1') {
      const web = spawn('npm', ['-w', 'web', 'run', 'dev'], { cwd: APP_ROOT, stdio: 'inherit', env: process.env });
      children.push(web);
      web.on('exit', (c) => { if (!stopping) log(`화면(Vite)이 꺼졌다(코드 ${c})`); });
    } else {
      log('화면(app/web) 개발 서버 없이 API 만 띄운다');
    }
  }
  await app.ready;
  log(app.ctx.seedError ? `시연 준비 실패: ${app.ctx.seedError}` : `준비됨: API ${app.url}`);
}

main().catch((e) => { console.error(`[알제] ${e instanceof Error ? e.stack : e}`); process.exit(1); });
