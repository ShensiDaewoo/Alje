// G-051 양도 통지서(체인 밖 문서). bundles.ts 가 등록한다.
//   GET /api/notices                       묶음(달 × 공급업체–채무자 쌍) 목록
//   GET /api/notices/:batch?format=md|json 그 달의 통지서(쌍마다 하나). md 는 통지서들을 한 파일로 잇는다
// 매입 금융회사(관리자·심사 담당)는 모두, 업체는 자기 통지서만 본다. 통지서의 sha256 은 체인 밖에 둔다(notice_hash 칸은 설계).
import { createHash } from 'node:crypto';
import { NOTICE_AFTER_NOTE, batchesOf, groupNotices, pairYear, renderNoticeMd, type Notice, type NoticeBatch, type NoticeBatchView } from '../../shared/bundles.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { dating, type BRoute } from './bundles.ts';
import { noteView } from './views.ts';

async function all(ctx: Ctx, role: RoleId) {
  const kind = ctx.role(role).kind;
  if (kind !== 'admin' && kind !== 'attestor' && kind !== 'supplier') fail(403, 'RoleNotAllowed', '양도 통지서는 매입 금융회사와 그 업체가 봅니다.', '역할을 매입 금융회사(관리자)로 바꾸세요.');
  const s = await ctx.chain.snapshot();
  const me = kind === 'supplier' ? ctx.pubkey(role).toBase58() : null;
  const views = [...s.notes.values()].filter((n) => !me || n.supplier.toBase58() === me).map((n) => noteView(ctx, s, n, role));
  const { dateOf } = dating(ctx, s.now);
  const admin = ctx.roleDefs().find((d) => d.kind === 'admin');
  return groupNotices(views, dateOf, admin?.label ?? '매입 금융회사');
}

export function finishNotice(x: Omit<Notice, 'markdown' | 'sha256'>): Notice {
  const markdown = renderNoticeMd(x);
  return { ...x, markdown, sha256: createHash('sha256').update(markdown).digest('hex') };
}

export async function noticeBatches(ctx: Ctx, role: RoleId): Promise<{ batches: NoticeBatch[]; note: string }> {
  return { batches: batchesOf(await all(ctx, role)), note: NOTICE_AFTER_NOTE };
}

export async function noticeBatch(ctx: Ctx, role: RoleId, batch: string): Promise<NoticeBatchView> {
  if (!/^\d{4}-\d{2}$/.test(batch)) fail(400, 'BadInput', '묶음은 YYYY-MM(시연 날짜의 달)입니다.');
  const xs = await all(ctx, role);
  const notices = xs.filter((x) => x.batch === batch).map(finishNotice);
  if (!notices.length) fail(404, 'NotFound', `${batch} 묶음에 양도한 채권이 없습니다.`, '선지급(양도)이 끝난 채권만 통지서에 들어갑니다.');
  return { batch, notices, note: NOTICE_AFTER_NOTE, pairYear: pairYear(xs) };
}

export function registerNotices(route: BRoute, ctx: Ctx) {
  route('GET', '/api/notices', async (r) => noticeBatches(ctx, r.role));
  route('GET', '/api/notices/:batch', async (r) => {
    const v = await noticeBatch(ctx, r.role, r.params.batch);
    if ((r.query.get('format') ?? 'json') !== 'md') return v;
    const body = Buffer.from(v.notices.map((n) => `${n.markdown}\n<!-- sha256 ${n.sha256} -->\n`).join('\n---\n\n'));
    r.res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`양도통지서_${v.batch}.md`)}` });
    r.res.end(body);
    return { handled: true };
  });
}
