import { useState } from 'react';
import { Link } from 'wouter';
import { FILTERS, NoteList, VName } from '../components/NoteList';
import { Hero } from '../components/Hero';
import { BEmpty, BriefWrap, Usd } from '../components/Brief';
import { Icon } from '../components/icons';
import { ErrorBox, Loading, Panel } from '../components/ui';
import { useChainNow, useData, useSession } from '../lib/session';
import { useIsMobile } from '../lib/useIsMobile';
import type { ActionId, NoteX } from '../api/types';
import { noteTone } from './public/VesselPage';

/** 휴대폰 간단 화면의 여섯 칸 거르기. 세는 규칙은 전체 화면(NoteList)과 같다 */
const SIX_M: [string, string][] = [['all', '전체'], ['open', '진행'], ['held', '보류'], ['advanced', '선지급'], ['pastDue', '만기 지남'], ['overdue', '연체']];

export function AllNotes({ title, operator = false }: { title: string; operator?: boolean }) {
  const { role } = useSession();
  const { data, error } = useData((api) => api.notes());
  const mobile = useIsMobile();
  return (
    <div className="page">
      <Hero title={<>{title}</>} />
      <BriefWrap more="모두 보기" brief={mobile && data ? <NotesBrief notes={data} manage={operator && role?.kind === 'admin'} /> : null}>
      <div className="page-head">
        <div>
          <p className="lead">
            {operator
              ? '연체 표시, 분쟁 판정, 선지급 전 취소, 감액 종결, 상각을 여기서 합니다. 단추를 누르면 돈이 어떻게 움직이는지 먼저 보여 줍니다.'
              : '모든 업체의 채권입니다. 줄을 누르면 기록과 서명 자리가 보입니다.'}
          </p>
        </div>
      </div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : (
        <Panel className="flush">
          <NoteList notes={data ?? []} showSupplier showActions={operator && role?.kind === 'admin'} />
        </Panel>
      )}
      </BriefWrap>
    </div>
  );
}

/** 휴대폰 간단 화면: 여섯 칸 거르기와 위에서 몇 줄. manage 면 줄마다 지금 할 일 단추 하나(채권 화면에서 한다) */
function NotesBrief({ notes, manage }: { notes: NoteX[]; manage: boolean }) {
  const [f, setF] = useState('all');
  const now = useChainNow(5000);
  const defs = SIX_M.map(([id, label]) => ({ id, label, match: FILTERS.find((x) => x.id === id)!.match }));
  const cur = defs.find((x) => x.id === f) ?? defs[0];
  // 줄의 단추는 지금 되는 일 하나. 취소와 상각은 채권 화면 안에서만 고른다
  const todo = (n: NoteX) => n.actions.find((a) => a.enabled && a.id !== 'cancelUnadvanced' && a.id !== 'writeOff');
  let list = notes.filter((n) => cur.match(n, now));
  // 채권 관리: 지금 할 일이 있는 줄을 위로
  if (manage) list = [...list].sort((a, b) => Number(!!todo(b)) - Number(!!todo(a)));
  const shown = list.slice(0, manage ? 4 : 6);
  const firstAdvance = shown.find((n) => todo(n)?.id === 'advance')?.fp;
  return (
    <>
      <div className="ma-chips" role="group" aria-label="상태로 거르기">
        {defs.map((x) => <button key={x.id} type="button" aria-pressed={f === x.id} onClick={() => setF(x.id)}>{x.label} <span className="num">{notes.filter((n) => x.match(n, now)).length}</span></button>)}
      </div>
      {shown.length === 0 ? <BEmpty><b>{cur.label} 채권이 없습니다</b></BEmpty> : manage ? (
        <div className="ma-cards">
          {shown.map((n) => { const t = noteTone(n, now); const a = todo(n); return (
            <div key={n.fp} className="ma-mrow">
              <Link href={`/notes/${n.fp}`} className="ma-mmain">
                <span className="ma-t"><VName label={n.vessel.label} /> 송장 {n.line}</span>
                <span className={`ma-s ${t.tone}`}>{t.text}</span>
                <b className="ma-v num"><Usd v={n.face.usd} /></b>
              </Link>
              <Link href={`/notes/${n.fp}`} className={`btn ${n.fp === firstAdvance ? 'route' : 'secondary'}`}>{a ? ACT_M[a.id] ?? '보기' : '보기'}</Link>
            </div>
          ); })}
        </div>
      ) : (
        <div className="ma-list">
          {shown.map((n) => { const t = noteTone(n, now); return (
            <Link key={n.fp} href={`/notes/${n.fp}`} className="ma-row">
              <span className="ma-l"><span className="ma-ico"><Icon name="ship" size={20} /></span><span className="ma-t"><VName label={n.vessel.label} /> 송장 {n.line}</span><span className={`ma-s ${t.tone}`}>{t.text}</span></span>
              <b className="ma-v num"><Usd v={n.face.usd} /></b>
            </Link>
          ); })}
        </div>
      )}
    </>
  );
}

/** 단추에 들어가게 줄인 할 일 이름 */
const ACT_M: Partial<Record<ActionId, string>> = {
  advance: '선지급', repay: '상환', settleShort: '감액 종결', markOverdue: '연체 표시', resolveDispute: '분쟁 판정', dismissDispute: '분쟁 기각',
  verifyDocument: '대조', attestPaid: '입금 확인', openDispute: '분쟁 제기', recordPayment: '수금 신고', attachReceipt: '인수증', countersign: '확인 서명',
};
