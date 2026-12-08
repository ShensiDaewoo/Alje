import { useState } from 'react';
import { Link } from 'wouter';
import type { NoteX } from '../../api/types';
import { BEmpty, BriefWrap, Usd } from '../../components/Brief';
import { UnpaidChip } from '../../components/DemoParts';
import { Icon } from '../../components/icons';
import { NoteList, VName } from '../../components/NoteList';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Loading, StatusChip } from '../../components/ui';
import { Hero, Sec } from '../../components/Hero';
import { relDays } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';
import { useIsMobile } from '../../lib/useIsMobile';

/** 휴대폰 간단 화면의 네 칸 거르기(시안 Notes): 전체, 진행, 받음, 연체와 분쟁 */
const TABS: { id: string; label: string; match: (n: NoteX) => boolean }[] = [
  { id: 'all', label: '전체', match: () => true },
  { id: 'run', label: '진행', match: (n) => n.status === 'registered' },
  { id: 'paid', label: '받음', match: (n) => n.status === 'advanced' || n.status === 'repaid' },
  { id: 'late', label: '연체, 분쟁', match: (n) => n.status === 'overdue' || n.status === 'disputed' },
];
const OPEN = ['registered', 'advanced', 'overdue', 'disputed'];

/** 휴대폰의 내 채권: 합계, 거르기 네 칸, 위에서 다섯 줄. 나머지는 「모두 보기」 뒤에 있다. */
function NotesBrief({ list, openCount, openSum }: { list: NoteX[]; openCount: number; openSum: number }) {
  const [f, setF] = useState('all');
  const now = useChainNow(2000);
  const { spd } = useSession();
  const cur = TABS.find((t) => t.id === f) ?? TABS[0];
  const rows = list.filter(cur.match);
  return (
    <div className="mn">
      <div className="mn-sum"><span>열린 채권 {openCount}건</span><span className="num">합계 <Usd v={openSum} /></span></div>
      <div className="mn-tabs" role="group" aria-label="상태로 거르기">
        {TABS.map((t) => <button key={t.id} type="button" aria-pressed={f === t.id} onClick={() => setF(t.id)}>{t.label} <span className="num">{list.filter(t.match).length}</span></button>)}
      </div>
      {rows.length === 0 ? (
        <BEmpty><b>{list.length === 0 ? '아직 올린 채권이 없습니다' : `${cur.label} 채권이 없습니다`}</b></BEmpty>
      ) : (
        <div className="mn-list">
          {rows.slice(0, 5).map((n) => (
            <Link key={n.fp} href={`/notes/${n.fp}`} className="nrow mn-row" data-fp={n.fp}>
              <span className="mn-ico" aria-hidden="true"><Icon name="ship" size={22} /></span>
              <span className="mn-l">
                <b><VName label={n.vessel.label} /> 송장 {n.line}</b>
                <span className="mn-st"><StatusChip status={n.status} impaired={n.impaired} /><UnpaidChip n={n} now={now} />{n.status === 'registered' && n.review?.hold.held && <span className="chip warn">{n.review.hold.code === 'SupplementOpen' ? '보완 대기' : '매입 보류'}</span>}</span>
              </span>
              <span className="mn-r">
                <b className="num"><Usd v={n.face.usd} /></b>
                <span className="num">{OPEN.includes(n.status) ? `만기 ${relDays(n.dueTs, now, spd)}` : n.invoiceNo ? `송장 ${n.invoiceNo}` : ''}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
      {list.length === 0 && <Link href="/s/new" className="btn route wide b-cta">허가서 올리기</Link>}
    </div>
  );
}

export function SupplierNotes() {
  const { role } = useSession();
  const mobile = useIsMobile();
  const pubkey = role?.kind === 'supplier' ? role.pubkey ?? undefined : undefined;
  const { data, error } = useData((api) => (pubkey ? api.notes({ supplier: pubkey }) : new Promise<never>(() => {})), [pubkey]);
  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  if (!role) return <div className="page"><Loading what="업체 정보" /></div>;
  const list = data ?? [];
  const open = list.filter((n) => OPEN.includes(n.status));
  const openSum = open.reduce((a, n) => a + (n.face.usd - n.repaid.usd), 0);
  const sum = Math.round(openSum).toLocaleString('en-US');
  return (
    <div className="page mynotes">
      <Hero title="내 채권" webCard={<><span className="k">열린 채권, {open.length}건</span><span className="v num">USD {sum}</span></>} />
      <BriefWrap more={list.length > 5 ? `모두 보기 ${list.length}건` : '자세히 보기'} brief={!mobile ? null : data ? <NotesBrief list={list} openCount={open.length} openSum={openSum} /> : error ? <ErrorBox error={error} /> : <Loading />}>
      <div className="m-only open-sum">
        <Sec title="열린 채권" meta={`${open.length}건, 합성 데이터`} />
        <div className="big num">USD {sum}</div>
      </div>
      <div className="web-only"><Sec title="채권 목록" meta={`전체 ${list.length}건, 합성 데이터`} /></div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : (
        <NoteList notes={list} six empty={<Empty title="아직 올린 채권이 없습니다"><Link href="/s/new">허가서를 올리면</Link> 송장 줄마다 채권이 생깁니다.</Empty>} />
      )}
      </BriefWrap>
    </div>
  );
}
