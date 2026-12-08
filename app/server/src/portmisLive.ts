// PORT-MIS 실제 줄의 갱신(G-030 실시간 연결). sources.ts 가 등록한다.
//   실시간: 환경 변수 PORTMIS_SERVICE_KEY 가 있으면 PORTMIS_POLL_MIN 분(기본 10)마다 tools/portmis_live.py 로 부산(청코드 020)
//           입출항을 묻고, 줄을 origin "실제"로 가져온다(가져오기 규칙은 사람이 올린 파일과 같다: 체류 시간만 보이고,
//           합성선과 이름이 같으면 받지 않는다). 키는 환경 변수로만 받고 자식 프로세스의 환경으로만 넘긴다(명령줄에 두지 않는다).
//   파일 갱신: 키가 없거나 부르기가 실패하면 내려받은 CSV(PORTMIS_FALLBACK_FILE, 기본 data/portmis/live_fallback.csv)가
//           있을 때 그 파일이 바뀌었으면 다시 읽는다. 운영자가 화면에서 올린 실제 줄도 파일 갱신으로 센다.
//   시험: PORTMIS_FIXTURE 에 합성 견본 응답 파일을 주면 부르지 않고 그 파일을 읽는다(상태에 fixture: true, 실제 응답이 아니다).
// 실제 응답은 아직 한 번도 받아 보지 못했다(docs/portmis-live.md).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { LIVE_NOTE, type LiveSourceMode, type LiveSourceStatus } from '../../shared/sources.ts';
import { REPO_ROOT, SERVER_DIR } from './config.ts';
import type { Ctx } from './ctx.ts';
import { importCalls } from './sources.ts';
import type { Store } from './store.ts';

type State = {
  mode: LiveSourceMode; lastUpdated: number | null; lastFrom: LiveSourceMode | null; lastError: string | null;
  lastCount: LiveSourceStatus['lastCount']; fileMtime: number; fixture: boolean; timer: NodeJS.Timeout | null; busy: boolean;
};
const states = new WeakMap<Store, State>();
const st = (ctx: Ctx): State => {
  let s = states.get(ctx.store);
  if (!s) {
    s = { mode: '파일 갱신', lastUpdated: null, lastFrom: null, lastError: null, lastCount: null, fileMtime: 0, fixture: false, timer: null, busy: false };
    states.set(ctx.store, s);
    ctx.store.wipeHooks.push(() => { const t = states.get(ctx.store); if (t) Object.assign(t, { lastUpdated: null, lastFrom: null, lastCount: null, fileMtime: 0 }); });
  }
  return s;
};

const key = () => (process.env.PORTMIS_SERVICE_KEY ?? '').trim();
const fixture = () => (process.env.PORTMIS_FIXTURE ?? '').trim();
const intervalMin = () => { const n = Number(process.env.PORTMIS_POLL_MIN ?? 10); return Number.isFinite(n) && n >= 0 ? n : 10; };
const fallbackFile = () => { const f = process.env.PORTMIS_FALLBACK_FILE ?? 'data/portmis/live_fallback.csv'; return isAbsolute(f) ? f : join(REPO_ROOT, f); };
const kstDay = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

/** 운영자가 화면에서 실제 줄을 올렸다(파일 갱신) */
export function markFileImport(ctx: Ctx, count: NonNullable<LiveSourceStatus['lastCount']>) {
  const s = st(ctx);
  Object.assign(s, { lastUpdated: Math.floor(Date.now() / 1000), lastFrom: '파일 갱신', lastCount: count });
}

export function liveStatus(ctx: Ctx): LiveSourceStatus {
  const s = st(ctx);
  const f = fallbackFile();
  return {
    mode: s.mode, lastUpdated: s.lastUpdated, lastFrom: s.lastFrom, keyConfigured: Boolean(key()), lastError: s.lastError, lastCount: s.lastCount,
    intervalMin: intervalMin(), port: '부산(020)', fixture: s.fixture,
    fallbackFile: relative(REPO_ROOT, f).startsWith('..') ? f : relative(REPO_ROOT, f), note: LIVE_NOTE,
  };
}

function liveOnce(): { rows: Record<string, unknown>[]; read: number } | { error: string } {
  const r = spawnSync('python3', ['-I', '-B', join(SERVER_DIR, 'py', 'sources_json.py')], {
    // 견본 응답은 날짜가 고정이라 기간으로 거르지 않는다
    input: JSON.stringify({ mode: 'live', since: fixture() ? null : kstDay(Date.now() - 2 * 86_400_000), fixture: fixture() || null }),
    encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, env: process.env,
  });
  let out: any = null;
  try { out = JSON.parse(r.stdout || 'null'); } catch { out = null; }
  if (!out) return { error: `실시간 조회 도구가 실패했습니다(${(r.stderr || '').replace(key() || '\u0000', '***').slice(-200) || r.status})` };
  if (out.live_error || out.error) return { error: String(out.live_error ?? out.error) };
  return { rows: out.rows ?? [], read: (out.rows ?? []).length };
}

/** 한 번 갱신: 실시간이 되면 실시간, 아니면 파일 갱신(파일이 바뀌었을 때만 다시 읽는다) */
export function refreshLive(ctx: Ctx): LiveSourceStatus {
  const s = st(ctx);
  if (s.busy) return liveStatus(ctx);
  s.busy = true;
  try {
    if (key() || fixture()) {
      const got = liveOnce();
      if ('rows' in got) {
        const res = importCalls(ctx, null, { rows: got.rows as any, origin: '실제' }, { system: true });
        Object.assign(s, {
          mode: '실시간', lastError: null, fixture: Boolean(fixture()), lastUpdated: Math.floor(Date.now() / 1000), lastFrom: '실시간',
          lastCount: { accepted: res.accepted.실제, updated: res.updated, read: got.read },
        });
        return liveStatus(ctx);
      }
      s.lastError = got.error;
    } else {
      s.lastError = 'PORTMIS_SERVICE_KEY 가 없습니다(공공데이터포털에서 키를 받으면 실시간으로 바뀝니다).';
    }
    s.mode = '파일 갱신';
    s.fixture = false;
    const f = fallbackFile();
    if (existsSync(f)) {
      const m = statSync(f).mtimeMs;
      if (m > s.fileMtime) {
        const res = importCalls(ctx, null, { csv: readFileSync(f, 'utf8'), origin: '실제' }, { system: true });
        Object.assign(s, { fileMtime: m, lastUpdated: Math.floor(Date.now() / 1000), lastFrom: '파일 갱신', lastCount: { accepted: res.accepted.실제, updated: res.updated, read: res.accepted.실제 + res.updated + res.refused.length } });
      }
    }
    return liveStatus(ctx);
  } catch (e) {
    s.lastError = `갱신 중 오류: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    s.mode = '파일 갱신';
    return liveStatus(ctx);
  } finally {
    s.busy = false;
  }
}

/** 서버가 뜰 때 한 번. PORTMIS_POLL_MIN=0 이면 돌지 않는다(시험). 키도 파일도 없으면 부르지 않고 상태만 남는다 */
export function startLivePoller(ctx: Ctx) {
  const s = st(ctx);
  const min = intervalMin();
  if (s.timer || min === 0) return;
  const tick = () => { try { if (key() || fixture() || existsSync(fallbackFile())) refreshLive(ctx); else s.lastError = liveStatus(ctx).keyConfigured ? s.lastError : 'PORTMIS_SERVICE_KEY 가 없습니다(공공데이터포털에서 키를 받으면 실시간으로 바뀝니다).'; } catch { /* 저장소가 닫힌 뒤 */ } };
  setTimeout(tick, 5_000).unref();
  s.timer = setInterval(tick, min * 60_000);
  s.timer.unref();
}
