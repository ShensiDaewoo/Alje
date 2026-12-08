// 채권 상세의 일곱 질문 묶음(G-038) 상자. 그 채권의 업체와 매입 금융회사(관리자·심사 담당)에게만 보인다.
import type { NoteDetail } from '../api/types';
import { QUORUM_NOTE } from '../api/bundles';
import { useSession } from '../lib/session';
import { SevenLinks } from '../pages/supplier/Receivables';
import { Panel, Tag } from './ui';

export function SevenBundleBox({ n }: { n: NoteDetail }) {
  const { role } = useSession();
  const mine = role?.kind === 'supplier' && role.pubkey === n.supplier.pubkey;
  if (!mine && role?.kind !== 'admin' && role?.kind !== 'attestor') return null;
  return (
    <Panel title={<>일곱 질문 묶음(금융회사 제출용) <Tag kind="offchain" /></>} meta="질문마다 서류 이름, 해시, 대조자 자리, 시각. 없으면 미확인">
      <p className="small" data-testid="seven-quorum">{QUORUM_NOTE}</p>
      <div style={{ marginTop: 8 }}><SevenLinks fp={n.fp} /></div>
    </Panel>
  );
}
