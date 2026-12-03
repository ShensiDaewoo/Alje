import { Link } from 'wouter';
import { NoteList } from '../../components/NoteList';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Loading, Panel } from '../../components/ui';
import { useData, useSession } from '../../lib/session';

export function SupplierNotes() {
  const { role } = useSession();
  const pubkey = role?.kind === 'supplier' ? role.pubkey ?? undefined : undefined;
  const { data, error } = useData((api) => (pubkey ? api.notes({ supplier: pubkey }) : new Promise<never>(() => {})), [pubkey]);
  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  if (!role) return <div className="page"><Loading what="업체 정보" /></div>;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>내 채권</h1>
          <p className="lead">허가서 한 장의 송장 줄 하나가 채권 하나입니다. 줄을 누르면 항적(지나온 길)과 다음 할 일이 보입니다.</p>
        </div>
        <Link href="/s/new" className="btn route">허가서 올리기</Link>
      </div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : (
        <Panel className="flush">
          <div>
            <NoteList notes={data ?? []} showActions empty={<Empty title="아직 올린 채권이 없습니다"><Link href="/s/new">허가서를 올리면</Link> 송장 줄마다 채권이 생깁니다.</Empty>} />
          </div>
        </Panel>
      )}
    </div>
  );
}
