// HTTP API(app-design.md 3절). 모두 JSON 이고 역할은 X-Role 머리글로 고른다(없으면 public).
// 성공한 GET 은 값을 바로 준다. 거래를 보내는 POST 는 TxResult 를 준다. 실패는 { ok:false, error: ApiError }.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { PROGRAM_ID } from '@hangjeok/lib';
import type { Health, NoteActionPath, PoolMoveKind, QuoteQuery } from '../../shared/types.ts';
import * as bank from './bank.ts';
import { bootstrap } from './bootstrap.ts';
import { registerDemoScene } from './demoScene.ts';
import type { AppConfig } from './config.ts';
import { Ctx, HttpError, fail, type ServerEvent } from './ctx.ts';
import { form7 } from './form7.ts';
import { gate1Routes } from './gate1.ts';
import type { RoleId } from './keys.ts';
import * as ops from './ops.ts';
import { inferSecondsPerDay, paramItems } from './params.ts';
import { reviewRoutes } from './review.ts';
import { startValidator, type Log } from './validator.ts';
import { debtorView, debtorsView, noteDetail, noteView, poolView, quote, rolesView, vesselView, vesselsView } from './views.ts';
import { registerPublicRoutes } from './s3routes.ts';
import { registerBundles } from './bundles.ts';
import { WalletTx, walletRoutes } from './walletTx.ts';
import { passkeyRoutes } from './passkey.ts';
import { registerRecordRoutes } from './records.ts';
import { registerSources } from './sources.ts';

type Req = { method: string; path: string; params: Record<string, string>; query: URLSearchParams; body: any; role: RoleId; raw: IncomingMessage; res: ServerResponse };
type Out = { status?: number; json?: unknown; text?: string; contentType?: string; headers?: Record<string, string>; handled?: boolean };
type Handler = (r: Req) => Promise<Out | unknown>;

const TX = Symbol('tx');
/** 거래 결과(TxResult)는 실패면 422 로 낸다 */
const tx = (r: unknown) => ({ [TX]: true, value: r });

export type App = {
  ctx: Ctx;
  server: Server;
  url: string;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  reset: () => Promise<void>;
  ready: Promise<void>;
};

export function createApp(cfg: AppConfig, opts: { log?: Log; seed?: boolean; serveWeb?: boolean } = {}): App {
  const log: Log = opts.log ?? ((m) => console.log(`[알제] ${m}`));
  const ctx = new Ctx(cfg);
  const routes: { method: string; re: RegExp; keys: string[]; h: Handler }[] = [];
  const route = (method: string, pattern: string, h: Handler) => {
    const keys: string[] = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, h });
  };
  let booting: Promise<void> = Promise.resolve();
  const notSeeding = () => {
    if (ctx.seeding) fail(503, 'Seeding', `시연 자료를 넣는 중입니다(${ctx.seeding}).`, '잠시 뒤 다시 하세요. 화면 위 상태가 "준비됨"이 되면 됩니다.');
  };

  // ───────────── 조회 ─────────────
  route('GET', '/api/health', async () => {
    const up = await ctx.chain.up();
    const deployed = up && (await ctx.chain.programDeployed());
    const config = up ? await ctx.chain.config().catch(() => null) : null;
    const h: Health = {
      rpc: cfg.rpcUrl, cluster: /127\.0\.0\.1|localhost/.test(cfg.rpcUrl) ? 'local' : cfg.rpcUrl.includes('devnet') ? 'devnet' : 'other',
      validatorUp: up, programDeployed: deployed, configReady: Boolean(config), chainTime: up ? await ctx.chain.now() : 0,
      demo: { secondsPerDay: config && !ctx.store.getMeta('secondsPerDay') ? inferSecondsPerDay(config) : ctx.secondsPerDay, signing: 'server-demo-keys' },
      programId: PROGRAM_ID.toBase58(),
      seeded: ctx.seeded, seeding: ctx.seeding, seedError: ctx.seedError, managedValidator: ctx.validator?.managed ?? false,
      programStale: ctx.validator?.programStale ?? false, programSha256: ctx.validator?.program?.sha256,
      adminMatches: config ? config.admin.equals(ctx.keys.admin.publicKey) : undefined,
      adminNotAttestor: config ? !config.attestors.some((a) => a.equals(config.admin)) : undefined,
    };
    return h;
  });
  route('GET', '/api/roles', async () => rolesView(ctx, await ctx.chain.snapshot()));
  route('GET', '/api/pool', async () => poolView(await ctx.chain.snapshot()));
  route('GET', '/api/params', async () => {
    const c = (await ctx.chain.snapshot()).config;
    if (!c) fail(503, 'NotReady', '설정 계정이 아직 없습니다.');
    return paramItems(c!, ctx.secondsPerDay);
  });
  route('GET', '/api/notes', async (r) => {
    const s = await ctx.chain.snapshot();
    const q = r.query;
    let list = [...s.notes.values()];
    const sup = q.get('supplier');
    if (sup) {
      const pk = ctx.roleDefs().some((d) => d.id === sup) ? ctx.pubkey(sup as RoleId).toBase58() : sup;
      list = list.filter((n) => n.supplier.toBase58() === pk);
    }
    const views = list.map((n) => noteView(ctx, s, n, r.role));
    const st = q.get('status');
    const dk = q.get('debtor');
    const vk = q.get('vessel');
    return views
      .filter((v) => !st || st.split(',').includes(v.status) || st.split(',').includes(String(v.statusCode)))
      .filter((v) => !dk || v.debtor.key === dk || v.debtor.label === dk)
      .filter((v) => !vk || v.vessel.key === vk || v.vessel.label === vk)
      .sort((a, b) => b.deliveryTs - a.deliveryTs || a.line - b.line);
  });
  route('GET', '/api/notes/:fp', async (r) => {
    const { s, n } = await ops.loadNote(ctx, r.params.fp);
    return noteDetail(ctx, s, n, r.role);
  });
  route('GET', '/api/quote', async (r) => {
    const q = Object.fromEntries(r.query.entries()) as unknown as QuoteQuery;
    return quote(ctx, await ctx.chain.snapshot(), { ...q, faceUsd: Number(q.faceUsd ?? 0) });
  });
  route('GET', '/api/vessels', async () => vesselsView(ctx, await ctx.chain.snapshot()));
  route('GET', '/api/vessels/:key', async (r) => {
    const s = await ctx.chain.snapshot();
    const row = ctx.store.vesselByAny(r.params.key);
    const v = vesselView(ctx, s, row?.key ?? r.params.key.toLowerCase(), row);
    if (!v) fail(404, 'VesselNotFound', '그런 배가 없습니다.');
    return v;
  });
  route('GET', '/api/debtors', async () => debtorsView(ctx, await ctx.chain.snapshot()));
  route('GET', '/api/debtors/:key', async (r) => {
    const s = await ctx.chain.snapshot();
    const key = ctx.store.debtorByName(r.params.key)?.key ?? r.params.key.toLowerCase();
    const d = debtorView(ctx, s, key);
    if (!d) fail(404, 'DebtorNotFound', '그런 채무자 그룹이 없습니다.');
    return d;
  });
  route('GET', '/api/files/:sha', async (r) => {
    const f = ctx.store.fileBySha(r.params.sha.toLowerCase());
    if (!f?.path || !existsSync(f.path)) fail(404, 'FileNotFound', '서버에 그 파일이 없습니다(해시만 기록된 파일일 수 있습니다).');
    r.res.writeHead(200, { 'Content-Type': f!.mime, 'Cache-Control': 'private, max-age=3600' });
    createReadStream(f!.path!).pipe(r.res);
    return { handled: true };
  });
  route('GET', '/api/reports/form7.csv', async (r) => {
    const out = await form7(ctx, r.role, { supplier: r.query.get('supplier') ?? undefined, asof: r.query.get('asof') ?? undefined, format: r.query.get('format') ?? undefined });
    if (out.kind === 'json') return out.body;
    return { text: out.body, contentType: out.contentType, headers: { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}` } };
  });
  route('GET', '/api/audit', async (r) => ctx.store.recentAudit(Number(r.query.get('limit') ?? 50)));
  route('GET', '/api/events', async (r) => {
    const res = r.res;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    res.write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`);
    const on = (ev: ServerEvent) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    ctx.events.on('event', on);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    r.raw.on('close', () => { clearInterval(ping); ctx.events.off('event', on); });
    return { handled: true };
  });

  // ───────────── 거래 ─────────────
  route('POST', '/api/permits', async (r) => { notSeeding(); return ops.createPermit(ctx, r.role, r.body); });
  route('POST', '/api/notes', async (r) => { notSeeding(); return tx(await ops.registerNote(ctx, r.role, r.body)); });
  route('POST', '/api/notes/:fp/files', async (r) => { notSeeding(); return tx(await ops.attachFile(ctx, r.role, r.params.fp, r.body)); });
  const ACTIONS: NoteActionPath[] = ['countersign', 'verify', 'advance', 'payment', 'attest-paid', 'overdue', 'dispute', 'resolve', 'cancel', 'dismiss', 'settle-short', 'write-off', 'repay', 'debtor-key', 'consent-short',
    'question-doc', 'attest-question', 'approve', 'revoke-approval', 'no-finance', 'hold', 'clear-hold', 'buyback', 'book-debt', 'recover'];
  route('POST', '/api/notes/:fp/:action', async (r) => {
    notSeeding();
    const a = r.params.action as NoteActionPath;
    if (!ACTIONS.includes(a)) fail(404, 'NoSuchAction', `모르는 행동입니다: ${a}`);
    return tx(await ops.noteAction(ctx, r.role, r.params.fp, a, r.body ?? {}));
  });
  route('POST', '/api/bank/statements', async (r) => bank.statements(ctx, r.role, r.body?.csv ?? (typeof r.body === 'string' ? r.body : '')));
  route('POST', '/api/bank/apply', async (r) => { notSeeding(); return bank.apply(ctx, r.role, r.body?.items ?? r.body); });
  route('POST', '/api/vessels/:key/screening', async (r) => { notSeeding(); return tx(await ops.attestScreening(ctx, r.role, resolveVessel(r.params.key), r.body ?? {})); });
  route('POST', '/api/vessels/:key/calls', async (r) => { notSeeding(); return tx(await ops.attestPortCall(ctx, r.role, resolveVessel(r.params.key), r.body ?? {})); });
  for (const k of ['deposit', 'withdraw', 'junior-deposit', 'junior-withdraw'] as PoolMoveKind[]) {
    route('POST', `/api/pool/${k}`, async (r) => { notSeeding(); return tx(await ops.poolMove(ctx, r.role, k, r.body ?? {})); });
  }
  route('POST', '/api/suppliers/:pubkey/release-reserve', async (r) => { notSeeding(); return tx(await ops.releaseReserve(ctx, r.role, r.params.pubkey)); });
  route('POST', '/api/members', async (r) => { notSeeding(); return tx(await ops.members(ctx, r.role, r.body)); });
  route('POST', '/api/admin/withdraw-fees', async (r) => { notSeeding(); return tx(await ops.withdrawFees(ctx, r.role, r.body ?? {})); });
  route('POST', '/api/admin/pause', async (r) => { notSeeding(); return tx(await ops.pause(ctx, r.role, Boolean(r.body?.paused))); });
  reviewRoutes(route, ctx, notSeeding); // 심사 점검표·허가 지문 맞추기·보완 요청·지표(체인 밖, review.ts)
  route('POST', '/api/demo/reset', async () => {
    if (!ctx.validator?.managed) fail(409, 'NotManaged', '서버가 띄운 검증기가 아니라 원장을 지울 수 없습니다(HJ_RPC 로 붙은 경우).', '검증기를 직접 다시 시작하세요.');
    if (ctx.seeding) fail(503, 'Seeding', `시연 자료를 넣는 중입니다(${ctx.seeding}).`);
    void reset().catch((e) => { ctx.seedError = String(e); log(`다시 시작 실패: ${e}`); });
    return { ok: true, tx: '', message: '원장을 새로 시작하고 합성 자료를 다시 넣습니다. 상태는 /api/health 의 seeding 을 보세요.' };
  });
  route('POST', '/api/demo/seed', async () => {
    if (ctx.seeding) fail(503, 'Seeding', `시연 자료를 넣는 중입니다(${ctx.seeding}).`);
    booting = runBootstrap();
    return { ok: true, tx: '', message: '합성 자료를 넣습니다(이미 있는 것은 건너뜁니다).' };
  });

  registerPublicRoutes(route, ctx, { notSeeding, tx });
  registerDemoScene(route, ctx, cfg, log, (p) => { booting = Promise.all([booting, p]).then(() => {}); });

  const resolveVessel = (k: string) => ctx.store.vesselByAny(k)?.key ?? k;
  registerRecordRoutes(route, ctx); // 점수 이력·고객확인·감액 동의·등록 연체정보·배의 당사자(체인 밖, server/src/records.ts)
  registerSources(route, ctx, notSeeding); // 공개 원천 대역과 경보(체인 밖, server/src/sources.ts)
  gate1Routes(ctx, route); // 관문 1 업체 도구·제재 대조·시연 측정(체인 밖, server/src/gate1.ts)
  registerBundles(route, ctx, { notSeeding, tx }); // 체인 밖 묶음과 장부(server/src/bundles.ts)
  const wallet = new WalletTx(ctx);
  walletRoutes(route, wallet, notSeeding, tx); // 지갑 서명 모드: 서명 안 한 거래 돌려주기·받기, 지갑 회원 등록(server/src/walletTx.ts)
  passkeyRoutes(route, ctx); // 선장 패스키 인수 확인(체인 밖 검증, server/src/passkey.ts)

  // ───────────── 서버 ─────────────
  const web = cfg.webDist;
  const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
  const serveStatic = (path: string, res: ServerResponse): boolean => {
    if (!opts.serveWeb || !existsSync(join(web, 'index.html'))) return false;
    const p = normalize(join(web, decodeURIComponent(path)));
    const file = p.startsWith(web) && existsSync(p) && statSync(p).isFile() ? p : join(web, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
    return true;
  };

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const method = (req.method ?? 'GET').toUpperCase();
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (method === 'GET' && serveStatic(url.pathname, res)) return;
        return send(res, 404, { ok: false, error: { code: 'NotFound', message: '없는 주소입니다.' } });
      }
      const hit = routes.map((r) => ({ r, m: r.method === method ? r.re.exec(url.pathname) : null })).find((x) => x.m);
      if (!hit) {
        const any = routes.some((r) => r.re.test(url.pathname));
        return send(res, any ? 405 : 404, { ok: false, error: { code: any ? 'MethodNotAllowed' : 'NotFound', message: any ? '이 주소는 그 방법(GET/POST)을 받지 않습니다.' : `없는 API 입니다: ${url.pathname}` } });
      }
      const params = Object.fromEntries(hit.r.keys.map((k, i) => [k, decodeURIComponent(hit.m![i + 1])]));
      const roleId = (req.headers['x-role'] as string | undefined)?.trim() || 'public';
      ctx.role(roleId);
      const body = method === 'POST' ? await readBody(req) : undefined;
      const out = (await wallet.wrap(req.headers, roleId as RoleId, res, () => hit.r.h({ method, path: url.pathname, params, query: url.searchParams, body, role: roleId as RoleId, raw: req, res }))) as any;
      if (out && out.handled) return;
      if (out && out[TX]) {
        const v = out.value as { ok: boolean };
        return send(res, v.ok ? 200 : 422, v);
      }
      if (out && typeof out === 'object' && 'text' in out && typeof out.text === 'string') {
        res.writeHead(out.status ?? 200, { 'Content-Type': out.contentType ?? 'text/plain; charset=utf-8', ...(out.headers ?? {}) });
        return res.end(out.text);
      }
      return send(res, 200, out);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { ok: false, error: e.error });
      const msg = e instanceof Error ? e.message : String(e);
      const down = /ECONNREFUSED|fetch failed|failed to get/i.test(msg);
      if (!res.headersSent) {
        send(res, down ? 503 : 500, { ok: false, error: down
          ? { code: 'RpcUnavailable', message: '검증기(RPC)에 닿지 않습니다.', hint: '검증기가 켜져 있는지 보세요(npm run dev 가 함께 띄운다).' }
          : { code: 'ServerError', message: `서버 오류: ${msg}`, hint: '서버 기록을 보세요.' } });
      }
    }
  });

  async function runBootstrap() {
    ctx.seedError = null;
    try {
      await bootstrap(ctx, log, { seed: opts.seed !== false });
    } catch (e) {
      ctx.seedError = e instanceof Error ? e.message : String(e);
      ctx.seeding = null;
      log(`시연 준비 실패: ${ctx.seedError}`);
    }
    ctx.emit({ type: 'seed', message: ctx.seedError ?? 'ready' });
    ctx.emit({ type: 'changed' });
  }

  async function reset() {
    ctx.seeded = false;
    ctx.seeding = '원장 새로 시작';
    await ctx.validator?.stop();
    ctx.chain.invalidate();
    ctx.validator = await startValidator(cfg, log, { reset: true });
    ctx.seeding = null;
    booting = runBootstrap();
    await booting;
  }

  let url = '';
  const app: App = {
    ctx, server,
    get url() { return url; },
    ready: Promise.resolve(),
    async start() {
      ctx.validator = await startValidator(cfg, log);
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(cfg.httpPort, '127.0.0.1', () => resolve());
      });
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      log(`API ${url}`);
      booting = runBootstrap();
      app.ready = booting;
    },
    async stop() {
      await booting.catch(() => {});
      await new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections?.();
      await ctx.validator?.stop();
      ctx.store.close();
    },
    reset,
  };
  return app;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 25 * 1024 * 1024) fail(413, 'TooLarge', '요청이 너무 큽니다(25MB까지).');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  const ct = String(req.headers['content-type'] ?? '');
  if (ct.includes('text/csv') || ct.includes('text/plain')) return { csv: text };
  try { return JSON.parse(text); } catch { return fail(400, 'BadJson', '본문이 JSON 이 아닙니다.'); }
}
