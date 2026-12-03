import { Link } from 'wouter';
import { CapBar, ScoreGauge } from '../../components/charts';
import { NoteList } from '../../components/NoteList';
import { ErrorBox, Loading, Panel, Tag } from '../../components/ui';
import { pct, short } from '../../lib/format';
import * as R from '../../api/rules';
import { useData } from '../../lib/session';

export function DebtorPage({ dkey }: { dkey: string }) {
  const { data: d, error } = useData((a) => a.debtor(dkey), [dkey]);
  const { data: notes } = useData((a) => a.notes({ debtor: dkey }), [dkey]);
  if (error && !d) return <div className="page"><div className="crumb"><Link href="/p">공개 조회</Link></div><ErrorBox error={error} /></div>;
  if (!d) return <div className="page"><Loading what="채무자" /></div>;
  const base = R.BASE_BPS[d.grade];
  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/p">공개 조회</Link><span>/</span><span>채무자</span></div>
          <h1>{d.label ?? short(d.key, 8, 6)} <Tag kind="synthetic" /></h1>
          <p className="lead">돈 낼 회사(발주 회사 그룹)의 결제 이력입니다. 지문 <span className="mono">{short(d.key, 8, 6)}</span>{d.aliases?.length ? ` · 같은 그룹 이름: ${d.aliases.join(', ')}` : ''}</p>
        </div>
      </div>
      <div className="grid-2">
        <Panel title="결제 이력 점수" meta="이 점수가 다음 송장의 선지급 비율을 정합니다">
          <div className="row" style={{ alignItems: 'center', gap: 24 }}>
            <ScoreGauge score={d.score} grade={d.grade} label={`${d.label} 점수 ${d.score}점, ${d.grade}등급`} />
            <dl className="kv" style={{ minWidth: 200 }}>
              <dt>제때</dt><dd className="num">{d.onTime}</dd>
              <dt>지연</dt><dd className="num">{d.late}</dd>
              <dt>감액 종결</dt><dd className="num">{d.shortPaid}</dd>
              <dt>열린 연체</dt><dd className="num">{d.overdueOpen}</dd>
              <dt>상각</dt><dd className="num">{d.defaults}</dd>
            </dl>
          </div>
          <p className="small" style={{ marginTop: 10 }}>
            {base ? <>지금 {d.grade}등급 기본 선지급 {pct(base)}. 서류 대조만 있으면 −10%p, 수신인이 선장 및 선주가 아니면 −5%p, 그 밖 선적국이면 −5%p.</> : <>D등급은 사지 않습니다(DebtorNotEligible).</>}
          </p>
        </Panel>
        <Panel title="한도" meta="한 채무자 그룹에 풀의 30%까지">
          <CapBar used={d.capUsed.usd} limit={d.capLimit.usd} label="이 채무자 앞 나가 있는 액면" />
          <p className="small sub" style={{ marginTop: 10 }}>넘으면 선지급을 프로그램이 거절합니다(GroupCapExceeded).</p>
        </Panel>
      </div>
      <Panel title="이 채무자의 채권" className="flush">
        <NoteList notes={notes ?? []} showSupplier filterable={false} />
      </Panel>
    </div>
  );
}
