import { Link } from 'wouter';
import { ScoreGauge } from '../../components/charts';
import { NoteList } from '../../components/NoteList';
import { VesselNextInvoices } from '../../components/DemoParts';
import { ErrorBox, Fig, Ledger, Loading, Panel, Tag } from '../../components/ui';
import { chainTime, realAgo, short, usd } from '../../lib/format';
import { useChainNow, useData } from '../../lib/session';

const FLAG_TIER = ['확인 안 됨(5%p 삭감)', '우선특권 인정 선적국', '그 밖 선적국(5%p 삭감)'];

export function VesselPage({ vkey }: { vkey: string }) {
  const now = useChainNow(5000);
  const { data: v, error } = useData((a) => a.vessel(vkey), [vkey]);
  const { data: notes } = useData((a) => a.notes({ vessel: vkey }), [vkey]);
  if (error && !v) return <div className="page"><div className="crumb"><Link href="/p">공개 조회</Link></div><ErrorBox error={error} /></div>;
  if (!v) return <div className="page"><Loading what="배" /></div>;
  const calls = (v.calls ?? []).filter((c) => c.confirmed);
  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/p">공개 조회</Link><span>/</span><span>배</span></div>
          <h1>{v.name ?? v.label} <Tag kind="synthetic" /></h1>
          <p className="lead">{v.flag ?? '-'} · {FLAG_TIER[v.flagTier] ?? ''} · 지문 <span className="mono">{short(v.key, 8, 6)}</span>{v.groupLabel ? ` · 확정 관리회사 ${v.groupLabel}` : ''}</p>
        </div>
      </div>
      <div className="grid-2">
        <Panel title="결제 이력 점수" meta="500점에서 시작. 제때 +40(최대 400), 지연 −60, 감액 −40, 열린 연체 −150, 상각 −300">
          <div className="row" style={{ alignItems: 'center', gap: 24 }}>
            <ScoreGauge score={v.score} grade={v.grade} label={`${v.name} 점수 ${v.score}점, ${v.grade}등급`} />
            <dl className="kv" style={{ minWidth: 200 }}>
              <dt>제때</dt><dd className="num">{v.onTime}</dd>
              <dt>지연</dt><dd className="num">{v.late}</dd>
              <dt>감액 종결</dt><dd className="num">{v.shortPaid}</dd>
              <dt>열린 연체</dt><dd className="num">{v.overdueOpen}</dd>
              <dt>상각</dt><dd className="num">{v.defaults}</dd>
              <dt>열린 분쟁</dt><dd className="num">{v.disputesOpen}</dd>
            </dl>
          </div>
          <p className="small sub" style={{ marginTop: 8 }}>관문 2 설정에서는 이 점수로 값을 매기지 않습니다. 채무자 점수를 씁니다. 배 점수는 같은 배의 다른 업체가 참고하는 기록입니다.</p>
        </Panel>
        <div className="stack">
          <Ledger cols={2}>
            <Fig k="나가 있는 액면" v={usd(v.outstanding)} />
            <Fig k="지금까지 액면" v={usd(v.lifetimeFace)} />
          </Ledger>
          <Panel title="제재 심사와 기항">
            <dl className="kv">
              <dt>제재 명단</dt><dd>{v.sanctionListed ? <span className="chip bad">있음 · 등록·선지급 거절</span> : <span className="chip ok">없음</span>} <span className="small sub">{realAgo(v.screenedAsOf, now)} 심사(실제 시간)</span></dd>
              <dt>확정 기항</dt><dd>{v.callsConfirmed}회{v.callsConfirmed < 2 ? <span className="small sub"> · 선지급은 2회부터(VesselNotRecurring)</span> : ''}</dd>
            </dl>
            {calls.length > 0 && (
              <ul className="list small" style={{ marginTop: 8 }}>
                {calls.map((c) => <li key={c.arrival} style={{ padding: '6px 0' }}>{chainTime(c.arrival)} 입항 · 서명 자리 {c.votes.join('·')}{c.publicRecord ? ` · ${c.publicRecord.source}` : ''}</li>)}
              </ul>
            )}
          </Panel>
        </div>
      </div>
      <VesselNextInvoices vessel={v.label ?? v.key} notes={notes ?? []} />
      <Panel title="이 배의 채권" className="flush">
        <NoteList notes={notes ?? []} showSupplier filterable={false} />
      </Panel>
    </div>
  );
}
