import { NoteList } from '../components/NoteList';
import { Hero } from '../components/Hero';
import { ErrorBox, Loading, Panel } from '../components/ui';
import { useData, useSession } from '../lib/session';

export function AllNotes({ title, operator = false }: { title: string; operator?: boolean }) {
  const { role } = useSession();
  const { data, error } = useData((api) => api.notes());
  return (
    <div className="page">
      <Hero title={<>{title}</>} />
      <div className="page-head">
        <div>
          <p className="lead">
            {operator
              ? '연체 표시, 분쟁 판정, 선지급 전 취소, 감액 종결, 상각을 여기서 합니다. 단추를 누르면 돈이 어떻게 움직이는지 먼저 보여 줍니다.'
              : '모든 업체의 채권입니다. 줄을 누르면 항적과 서명 자리가 보입니다.'}
          </p>
        </div>
      </div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : (
        <Panel className="flush">
          <NoteList notes={data ?? []} showSupplier showActions={operator && role?.kind === 'admin'} />
        </Panel>
      )}
    </div>
  );
}
