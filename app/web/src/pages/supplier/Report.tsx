import { useState } from 'react';
import { Hero, Sec } from '../../components/Hero';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Spinner, Tag } from '../../components/ui';
import { Icon } from '../../components/icons';
import type { ApiError } from '../../api/types';
import { ApiFailure } from '../../api/types';
import { downloadText, parseCsvRows } from '../../lib/csv';
import { useSession } from '../../lib/session';
import { useGate1 } from '../../api/gate1';
import { FORM7_TITLE } from './Form7Preview';
import { BPA_MIN_COUNT, BPA_MIN_KRW, BpaCard, useBpa } from '../../components/BpaProgress';
import { BriefWrap, SRows } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';

const man = (krw: number) => Math.floor(krw / 10_000).toLocaleString('ko-KR');

/** 휴대폰의 실적표(시안 Report): 최근 1년 공급 건수와 총액, 입찰 기준 두 줄, 아래 단추 하나 */
function ReportBrief({ made, busy, onMake, onDl }: { made: number | null; busy: boolean; onMake: () => void; onDl: () => void }) {
  const b = useBpa();
  return (
    <>
      <section className="ms-card">
        <span className="ms-k">최근 1년 공급 실적</span>
        <b className="ms-v num">{b ? b.count : '-'}<span className="u">건</span></b>
        <span className="ms-s num">{b ? <>{man(b.krw)}<span className="u">만 원</span></> : '-'}</span>
      </section>
      <SRows rows={[
        { k: '입찰 기준 건수', v: <span className="num">{b ? b.count : '-'} / {BPA_MIN_COUNT}건</span>, strong: true, tone: b ? (b.count >= BPA_MIN_COUNT ? 'ok' : 'warn') : undefined },
        { k: '입찰 기준 총액', v: <span className="num">{b ? man(b.krw) : '-'} / {man(BPA_MIN_KRW)}만 원</span>, strong: true, tone: b ? (b.krw >= BPA_MIN_KRW ? 'ok' : 'warn') : undefined },
        { k: '실적표 파일', v: made === null ? '만들기 전' : `${made}건`, strong: made !== null },
      ]} />
      {made !== null && made > 0
        ? <button type="button" className="btn route wide b-cta" onClick={onDl}>CSV 내려받기</button>
        : <button type="button" className="btn route wide b-cta" onClick={onMake} disabled={busy}>{busy && <Spinner />}실적표 만들기</button>}
    </>
  );
}

/** 양식 7: 부산항만공사 「선용품 선적 실적 확인서」(공고 제2026-142호) 초안을 내가 올린 허가서 기록에서 만든다. 세관 서식이 아니다(B-019) */
export function Report() {
  const { api, role } = useSession();
  const g1 = useGate1();
  const [out, setOut] = useState<{ filename: string; csv: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const mobile = useIsMobile();
  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  const make = async () => {
    if (!role?.pubkey) return;
    setBusy(true); setError(null);
    try { setOut(await api.form7(role.pubkey)); } catch (e) { setError(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }); }
    setBusy(false);
  };
  const all = out ? parseCsvRows(out.csv) : [];
  // 맨 끝 한 칸짜리 줄은 표가 아니라 밑글(초안·확인 아님·원본 첨부)이다
  const width = all[0]?.length ?? 0;
  const rows = all.filter((r) => r.length === width);
  const notes = all.filter((r) => r.length !== width).map((r) => r.filter(Boolean).join(' '));
  const dl = () => { if (!out) return; downloadText(out.filename, out.csv); void g1.recordOutput('form7').catch(() => undefined); };
  const has = !!out && rows.length > 1;
  return (
    <div className="page f7">
      <Hero title="양식 7 실적표" sub={<span className="web-only">부산항만공사 선용품 선적 실적 확인서(양식 7) 초안</span>} />
      <BriefWrap brief={mobile ? <><ErrorBox error={error} /><ReportBrief made={out ? Math.max(0, rows.length - 1) : null} busy={busy} onMake={make} onDl={dl} /></> : null}>
      <Sec title="선박용품 적재 실적표" meta="합성 데이터" />
      <ErrorBox error={error} />
      <BpaCard />
      {!has && (
        <div className="card f7-make">
          <div className="f7-card">
            <span className="empty-ico"><Icon name="sheet" size={30} /></span>
            <h3>허가서 기록으로 실적표 만들기</h3>
            <p className="muted">생성한 뒤 CSV를 내려받을 수 있습니다.</p>
          </div>
          <button type="button" className="btn route" onClick={make} disabled={busy} data-testid="form7-make">{busy && <Spinner />}실적표 만들기</button>
          {out && rows.length <= 1 && <p className="muted" style={{ marginTop: 10 }}>채울 허가서가 없습니다. 허가서를 올리면 여기에 행이 생깁니다.</p>}
        </div>
      )}
      <div className="card f7-note">
        <h3>{has ? '이 표는 보조 자료입니다.' : '제출 전 확인하세요.'}</h3>
        <p className="muted" data-testid="form7-disclaimer">부산항만공사의 확인, 인증이 아닙니다. 원본 적재허가서를 함께 붙여 내야 합니다. 내용 책임은 업체에 있습니다.</p>
        <p className="muted">원화 금액은 시연용 환율로 계산합니다. {FORM7_TITLE}. <Tag kind="offchain" /></p>
      </div>
      {has && out && (
        <>
          <div className="f7-btns">
            <button type="button" className="btn secondary" onClick={make} disabled={busy} data-testid="form7-make">{busy && <Spinner />}실적표 만들기</button>
            <button type="button" className="btn route" onClick={dl} data-testid="form7-download">CSV 내려받기</button>
          </div>
          <div className="m-only"><Sec title="생성된 실적표" meta={`${Math.max(0, rows.length - 1)}건`} /></div>
          <div className="card f7-table">
            <div className="f7-file"><b>{out.filename}</b><span className="muted web-only">{Math.max(0, rows.length - 1)}건</span></div>
            <p className="muted m-only f7-hint">가로로 이동하면 나머지 열을 확인할 수 있습니다.</p>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr>{rows[0]?.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
                <tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={/^[\d,.]+$/.test(c) ? 'r num' : j === 2 ? 'num' : undefined}>{j >= 3 && /^\d+(\.\d+)?$/.test(c) ? Number(c).toLocaleString('en-US', c.includes('.') ? { minimumFractionDigits: 2 } : undefined) : c}</td>)}</tr>)}</tbody>
              </table>
            </div>
            <p className="small sub m-only" style={{ padding: '8px 4px 0' }}>신청번호, 원본 위치는 CSV에 포함됩니다.</p>
            {notes.map((n, i) => <p key={i} className="small sub" style={{ padding: '8px 4px 0' }}>{n}</p>)}
          </div>
        </>
      )}
      </BriefWrap>
    </div>
  );
}
