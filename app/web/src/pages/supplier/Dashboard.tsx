import { Link } from 'wouter';
import { RoleHint } from '../../components/Shell';
import { NoteList } from '../../components/NoteList';
import { ErrorBox, Fig, Ledger, Loading, Panel, Tag } from '../../components/ui';
import { nextStepText } from '../../components/Wake';
import { daysLabel, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { SupplierMetricsPanel } from './Metrics';
import { AccountConsentPanel } from '../../components/Records';

export function SupplierDashboard() {
  const { role, spd } = useSession();
  const pubkey = role?.kind === 'supplier' ? role.pubkey ?? undefined : undefined;
  const { data: notes, error } = useData((api) => (pubkey ? api.notes({ supplier: pubkey }) : new Promise<never>(() => {})), [pubkey]);

  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  if (!role) return <div className="page"><Loading what="업체 정보" /></div>;
  const list = notes ?? [];
  const open = list.filter((n) => ['registered', 'advanced', 'overdue', 'disputed'].includes(n.status));
  const receivable = open.reduce((a, n) => a + (n.face.usd - n.repaid.usd), 0);
  const advanced = list.filter((n) => n.status === 'advanced' || n.status === 'overdue').reduce((a, n) => a + n.advance.usd, 0);
  const week = open.filter((n) => n.dueInDays !== undefined && n.dueInDays >= 0 && n.dueInDays <= 7);
  const can = (n: (typeof list)[number], id: string) => n.actions.some((a) => a.id === id && a.enabled);
  const todo = list.filter((n) => (can(n, 'attachReceipt') && !n.receiptAttached) || can(n, 'recordPayment'));
  const waiting = list.filter((n) => n.status === 'registered' && n.receiptAttached);

  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <h1>{role?.label ?? '업체'}</h1>
          <p className="lead">세관에 낸 적재허가서 한 장에서 시작합니다. 받을 돈과 선지급, 유보금을 한눈에 봅니다. <Tag kind="synthetic" /></p>
        </div>
        <Link href="/s/new" className="btn route">허가서 올리기</Link>
      </div>
      <ErrorBox error={error} />
      {!notes && !error ? <Loading /> : (
        <>
          <Ledger>
            <Fig k="받을 돈" v={usd(receivable)} d={`열린 채권 ${open.length}건의 남은 액면`} />
            <Fig k="선지급 받은 돈" v={usd(advanced)} d="상환 전인 선지급 원금" />
            <Fig k={<>유보금 <Tag kind="chain" /></>} v={usd(role?.member?.reserve ?? 0)} d="상환 때 액면의 2%를 쌓아 둡니다. 열린 채권이 다 닫히면 돌려받습니다" />
            <Fig k="7일 안 만기" v={`${week.length}건`} d={`${usd(week.reduce((a, n) => a + n.face.usd - n.repaid.usd, 0))} · ${daysLabel(7, spd)}`} />
          </Ledger>

          <div className="grid-2e">
            <Panel title="내가 할 일" meta="인수증 붙이기, 수금 신고">
              {todo.length === 0 ? <p className="sub small">지금 할 일이 없습니다.</p> : (
                <ul className="list">
                  {todo.slice(0, 5).map((n) => (
                    <li key={n.fp} style={{ padding: '10px 0' }}>
                      <Link href={`/notes/${n.fp}`}><b>{n.vessel.label} · 줄 {n.line}</b></Link> <span className="small sub">{usd(n.face)} · {n.debtor.label ?? '발주 회사 칸 비움'}</span>
                      <div className="small">{nextStepText(n)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="매입 금융회사가 볼 것" meta="대조 서명과 선지급을 기다리는 채권">
              {waiting.length === 0 ? <p className="sub small">기다리는 채권이 없습니다.</p> : (
                <ul className="list">
                  {waiting.slice(0, 5).map((n) => (
                    <li key={n.fp} style={{ padding: '10px 0' }}>
                      <Link href={`/notes/${n.fp}`}><b>{n.vessel.label} · 줄 {n.line}</b></Link> <span className="small sub">{usd(n.face)}</span>
                      <div className="small">{nextStepText(n)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <SupplierMetricsPanel />
          <Panel title="내 장부 맞춰 보기" meta="체인 밖 · 점수에 들어가지 않음" actions={<Link href="/s/ledger" className="btn small secondary" data-testid="to-ledger">장부 열기</Link>}>
            <p className="small">매출 장부와 은행 입금 내역을 놓고 송장마다 입금됨·입금 대기·만기 지남을 봅니다. 업체 자신의 기록이며 매입 금융회사의 확인이 아닙니다. 여기서 양식 7 초안도 내려받습니다.</p>
          </Panel>
          <AccountConsentPanel />

          <Panel title="최근 채권" actions={<Link href="/s/notes" className="btn small secondary">모두 보기</Link>} className="flush">
            <div><NoteList notes={list.slice(0, 6)} filterable={false} /></div>
          </Panel>
        </>
      )}
    </div>
  );
}
