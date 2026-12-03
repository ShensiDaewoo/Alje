import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import type { ApiError, FileRef, NoteDetail, VesselX } from '../../api/types';
import { ActionBar } from '../../components/ActionBar';
import { Dialog } from '../../components/Dialog';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Loading, Panel, Spinner, StatusChip, Tag } from '../../components/ui';
import { chainTime, daysLabel, short, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { EVIDENCE_LABEL, RECIPIENT_LABEL, Seats } from '../NoteDetail';

type QKey = 'q2' | 'q3' | 'q5' | 'q7';
const REQUIRED: QKey[] = ['q2', 'q3', 'q5', 'q7'];

/** 대조 화면: 왼쪽은 가린 허가서 사본, 오른쪽은 업체가 적은 값. 일곱 질문을 보고 서명한다 */
export function Review({ fp }: { fp: string }) {
  const { role, api, txToast, bump, spd } = useSession();
  const { data: n, error } = useData((a) => a.note(fp), [fp]);
  const { data: v } = useData((a) => (n ? a.vessel(n.vessel.key) : Promise.resolve(undefined as VesselX | undefined)), [n?.vessel.key]);
  const [q, setQ] = useState<Record<QKey, boolean>>({ q2: false, q3: false, q5: false, q7: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => { setQ({ q2: false, q3: false, q5: false, q7: false }); setErr(null); }, [fp, role?.id]);

  if (error && !n) return <div className="page"><ErrorBox error={error} title="채권을 읽지 못했습니다" /></div>;
  if (!n) return <div className="page"><Loading what="대조 자료" /></div>;

  const me = role?.attestorIndex;
  const act = n.actions.find((a) => a.id === 'verifyDocument');
  const signed = me !== undefined && n.docVotes.includes(me);
  const allChecked = REQUIRED.every((k) => q[k]);
  const files = (n.offchain?.files ?? []) as FileRef[];
  const permitImg = files.find((f) => f.kind === 'permit' && f.url);
  const pf = n.offchain?.permitFields;
  const has = (k: FileRef['kind']) => files.some((f) => f.kind === k);
  const left = n.face.usd - n.repaid.usd;
  const callOk = (v?.callsConfirmed ?? 0) > 0;

  const sign = async () => {
    setBusy(true); setErr(null);
    const r = await api.act(n.fp, 'verify');
    setBusy(false);
    txToast(r.ok ? `서류 대조 서명(자리 ${me})` : '서류 대조 서명 거절', r, n.fp);
    if (!r.ok) setErr(r.error); else bump();
  };

  const box = (k: QKey, children: React.ReactNode) => (
    <label className="check" style={{ marginTop: 6 }}>
      <input type="checkbox" checked={q[k]} onChange={(e) => setQ((x) => ({ ...x, [k]: e.target.checked }))} data-q={k} disabled={signed} />
      <span>{children}</span>
    </label>
  );

  return (
    <div className="page stack">
      <RoleHint kinds={['attestor']} label="심사 담당" />
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/a">서명 대기열</Link><span>/</span><span>대조</span></div>
          <h1 className="row" style={{ gap: 12 }}>{n.vessel.label} · 줄 {n.line} 대조 <StatusChip status={n.status} /></h1>
          <p className="lead">{n.supplier.label} → {n.debtor.label ?? '발주 회사 칸 비움'} · <span className="num">{usd(n.face)}</span> <Tag kind="synthetic" /></p>
        </div>
        <Link href={`/notes/${n.fp}`} className="btn secondary">채권 항적 보기</Link>
      </div>

      <div className="compare">
        <div className="img-side">
          <h3>가린 사본 <Tag kind="offchain" /></h3>
          {permitImg
            ? <img src={permitImg.url} alt="업체가 올린 가린 적재허가서 사본" onClick={() => setZoom(true)} />
            : <p className="small sub">사본 사진이 없습니다. 업체에게 다시 올리라고 합니다.</p>}
          <p className="tiny sub" style={{ marginTop: 8 }}>주민등록번호·주소 칸은 업체 브라우저에서 가렸습니다. 원본은 업체에 남습니다. 지문 <code>{permitImg ? short(permitImg.sha256, 8, 6) : '-'}</code></p>
        </div>
        <div className="val-side">
          <h3>업체가 적은 값</h3>
          <table className="vals">
            <tbody>
              <tr><th><span className="no">①</span> 신청번호</th><td className="mono">{pf?.permitNoMasked ?? n.offchain?.permitNoMasked ?? '-'}</td></tr>
              <tr><th><span className="no">⑥</span> 사업자등록번호</th><td className="mono">{pf?.bizRegNo ?? '-'}</td></tr>
              <tr><th><span className="no">⑨</span> 최종입항신고번호</th><td className="mono">{pf?.entryNo ?? '-'}</td></tr>
              <tr><th><span className="no">⑩</span> 선명</th><td>{pf?.vesselName ?? n.vessel.label}</td></tr>
              <tr><th><span className="no">⑬</span> 국적</th><td>{pf?.nationality ?? '-'}</td></tr>
              <tr><th>금액합계</th><td className="num">{pf?.totalFace ? usd(pf.totalFace) : '-'}</td></tr>
              <tr><th>선장 확인란</th><td>{pf?.master ? `${pf.master.title ?? ''} ${pf.master.name ?? ''} · 스탬프 ${pf.master.stamp ? '있음' : '없음'}` : '-'}</td></tr>
              <tr><th>이 줄(송장)</th><td>줄 {n.line} · <span className="num">{usd(n.face)}</span> · {n.invoiceNo ?? '송장번호 없음'}</td></tr>
              <tr><th>발주 회사</th><td>{n.debtor.label ?? <b style={{ color: 'var(--warn)' }}>비어 있음</b>}</td></tr>
              <tr><th>송장 수신인</th><td>{n.recipient ? RECIPIENT_LABEL[n.recipient] : n.ownerOrdered ? '선장 및 선주' : '발주 법인'}</td></tr>
              <tr><th>만기</th><td>{chainTime(n.dueTs)} <span className="small sub">({daysLabel(Math.round((n.dueTs - n.deliveryTs) / spd), spd)})</span></td></tr>
              <tr><th>붙인 서류</th><td>{['receipt', 'po', 'invoice'].map((k) => <span key={k} className={`chip ${has(k as FileRef['kind']) ? 'ok' : 'plain'}`} style={{ marginRight: 4 }}>{{ receipt: '인수증', po: '발주서', invoice: '송장' }[k]} {has(k as FileRef['kind']) ? '있음' : '없음'}</span>)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <Panel title="심사자의 일곱 질문" meta="②③⑤⑦을 맞춰 본 뒤 서명합니다. 서명은 사본 대조이고, 세관·선장·발주자의 확인이 아닙니다.">
          <ol className="q7">
            <li>
              <span className="qn">①</span><span className="qt">그 배가 왔는가</span>
              <span className="qa">{callOk ? <><span className="chip ok">확인</span> 확정 기항 {v?.callsConfirmed}회(공개 입항 기록과 맞춘 자리 0 서명 포함) <Tag kind="chain" /></> : <><span className="chip warn">미확인</span> 확정된 입항이 없습니다. <Link href="/a/vessels">입항 확인으로</Link></>}</span>
            </li>
            <li>
              <span className="qn">②</span><span className="qt">적재가 허가됐는가</span>
              <span className="qa">사본의 ① 신청번호, ⑨ 최종입항신고번호, ⑩ 선명이 오른쪽 값과 같은지 봅니다.
                {box('q2', '허가서 사본과 적은 값이 맞습니다')}</span>
            </li>
            <li>
              <span className="qn">③</span><span className="qt">무엇을 받았는가</span>
              <span className="qa">인수증의 선장 서명과 본선 스탬프, 품목과 금액을 봅니다. 지금 증빙: {EVIDENCE_LABEL[n.evidence]}.{!n.receiptAttached && <b style={{ color: 'var(--warn)' }}> 인수증이 아직 없습니다.</b>}
                {box('q3', '인수증의 서명·스탬프와 금액이 맞습니다')}</span>
            </li>
            <li>
              <span className="qn">④</span><span className="qt">실제로 실렸는가</span>
              <span className="qa"><span className="chip warn">미확인</span> 세관의 적재완료 자료를 맞춰 보는 칸이 프로그램에 없습니다. <Tag kind="design" /></span>
            </li>
            <li>
              <span className="qn">⑤</span><span className="qt">누가 내기로 했는가</span>
              <span className="qa">발주서의 회사와 송장의 발주 회사 칸이 같은지 봅니다.{!n.debtor.label && <b style={{ color: 'var(--warn)' }}> 발주 회사 칸이 비었습니다. 서명해도 채무자는 확정되지 않고, 이 줄은 사지 않습니다.</b>}
                {box('q5', '발주서의 회사와 발주 회사 칸이 맞습니다')}</span>
            </li>
            <li>
              <span className="qn">⑥</span><span className="qt">지금 얼마가 남았는가</span>
              <span className="qa"><b className="num">{usd(left)}</b> 남음 · 입금 {usd(n.repaid)} <Tag kind="chain" /></span>
            </li>
            <li className="offchain">
              <span className="qn">⑦</span><span className="qt">넘길 수 있는 채권인가</span>
              <span className="qa">발주 계약에 양도 금지 조항이 있는지 매입 금융회사가 체인 밖에서 봅니다. 프로그램에 칸이 없습니다. 확인 전에는 사지 않습니다. <Tag kind="offchain" />
                {box('q7', '양도 제한이 없음을 계약서에서 확인했습니다(체인 밖)')}</span>
            </li>
          </ol>
        </Panel>

        <div className="stack">
          <Panel title="서명" meta="두 사람이 서명하면 증빙 등급이 서류 대조가 되고, 발주 회사가 채무자로 확정됩니다.">
            <Seats label="서류 대조" votes={n.docVotes} me={me} />
            <div style={{ marginTop: 14 }}>
              {signed ? (
                <p className="small"><span className="chip ok">서명함</span> 자리 {me}의 서명이 체인에 있습니다.{n.docVotes.length < 2 ? ' 다른 심사 담당의 서명을 기다립니다.' : ''}</p>
              ) : (
                <>
                  <button type="button" className="btn route" data-testid="sign-verify" disabled={busy || !act || !allChecked || !act.enabled}
                    onClick={() => sign()} title={!allChecked ? '②③⑤⑦을 먼저 확인하세요' : act && !act.enabled ? act.reason : undefined}>
                    {busy && <Spinner />}대조했습니다, 서명{me !== undefined ? `(자리 ${me})` : ''}
                  </button>
                  {!allChecked && <p className="hint-line" style={{ marginTop: 6 }}>②③⑤⑦ 네 칸을 확인하면 단추가 켜집니다.</p>}
                  {act && !act.enabled && <p className="hint-line" style={{ marginTop: 6 }}>지금 서명할 수 없습니다: {act.reason}{act.code ? ` (${act.code})` : ''}</p>}
                  {!act && <p className="hint-line" style={{ marginTop: 6 }}>심사 담당 역할만 서명합니다.</p>}
                </>
              )}
              <ErrorBox error={err} title="서명 거절" />
            </div>
          </Panel>
          <Panel title="이 채권의 다른 일">
            <ActionBar note={n as NoteDetail} exclude={['verifyDocument']} />
          </Panel>
        </div>
      </div>

      <Dialog open={zoom} title="가린 사본" onClose={() => setZoom(false)}>
        {permitImg && <img src={permitImg.url} alt="가린 적재허가서 사본 크게" style={{ width: '100%', height: 'auto' }} />}
      </Dialog>
    </div>
  );
}
