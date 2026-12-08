import { Link } from 'wouter';
import { NoteList } from '../../components/NoteList';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Loading } from '../../components/ui';
import { Hero, Sec } from '../../components/Hero';
import { useData, useSession } from '../../lib/session';

export function SupplierNotes() {
  const { role } = useSession();
  const pubkey = role?.kind === 'supplier' ? role.pubkey ?? undefined : undefined;
  const { data, error } = useData((api) => (pubkey ? api.notes({ supplier: pubkey }) : new Promise<never>(() => {})), [pubkey]);
  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  if (!role) return <div className="page"><Loading what="업체 정보" /></div>;
  const list = data ?? [];
  const open = list.filter((n) => ['registered', 'advanced', 'overdue', 'disputed'].includes(n.status));
  const sum = Math.round(open.reduce((a, n) => a + (n.face.usd - n.repaid.usd), 0)).toLocaleString('en-US');
  return (
    <div className="page mynotes">
      <Hero title="내 채권" webCard={<><span className="k">열린 채권 · {open.length}건</span><span className="v num">USD {sum}</span></>} />
      <div className="m-only open-sum">
        <Sec title="열린 채권" meta={`${open.length}건 · 합성 데이터`} />
        <div className="big num">USD {sum}</div>
      </div>
      <div className="web-only"><Sec title="채권 목록" meta={`전체 ${list.length}건 · 합성 데이터`} /></div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : (
        <NoteList notes={list} six empty={<Empty title="아직 올린 채권이 없습니다"><Link href="/s/new">허가서를 올리면</Link> 송장 줄마다 채권이 생깁니다.</Empty>} />
      )}
    </div>
  );
}
