import { STATUS_LABEL, type NoteX, type PoolView } from '../api/types';
import { chainTime, short, usd } from '../lib/format';
import { Panel, Tag } from './ui';

/** 채권 상세: 실물 서류와 온체인 기록을 나란히 놓는다. 서류는 체인 밖에 두고 지문만 올린다. */
export function RealOnchain({ n }: { n: NoteX }) {
  const files = n.offchain?.files ?? [];
  const count = (k: string) => files.filter((f) => f.kind === k).length;
  const permitNo = n.offchain?.permitNoMasked ?? n.permitNo;
  return (
    <Panel title="실물과 온체인 기록" meta="서류는 체인 밖에 두고 지문만 올립니다." className="roc">
      <div className="roc-grid">
        <div>
          <h3>실물 서류 <Tag kind="offchain" /></h3>
          <dl className="kv">
            <dt>적재허가서</dt><dd className="num">{permitNo ?? '번호 가림'}</dd>
            <dt>송장</dt><dd className="num">{n.invoiceNo ?? n.offchain?.invoiceNo ?? '-'}</dd>
            <dt>붙인 사본</dt>
            <dd>{files.length === 0 ? '없음' : (
              <>
                {count('permit') > 0 && <span className="kv-item">허가서 {count('permit')}</span>}
                {count('invoice') > 0 && <span className="kv-item">송장 {count('invoice')}</span>}
                {count('po') > 0 && <span className="kv-item">발주서 {count('po')}</span>}
                {count('receipt') > 0 && <span className="kv-item">인수증 {count('receipt')}</span>}
              </>
            )}</dd>
          </dl>
        </div>
        <div>
          <h3>온체인 기록 <Tag kind="chain" /></h3>
          <dl className="kv">
            <dt>채권 지문</dt><dd className="mono">{short(n.fp, 8, 6)}</dd>
            <dt>허가 지문</dt><dd className="mono">{short(n.permitKey, 8, 6)}</dd>
            <dt>액면</dt><dd className="num">{usd(n.face)}</dd>
            <dt>만기</dt><dd className="num">{chainTime(n.dueTs)}</dd>
            <dt>상태</dt><dd>{STATUS_LABEL[n.status]}</dd>
          </dl>
        </div>
      </div>
      <p className="roc-note">허가서 번호와 배로 만든 지문이 온체인 기록의 허가 지문과 같아야 합니다. 같은 허가서의 같은 줄을 두 번 올리면 프로그램이 거절합니다.</p>
    </Panel>
  );
}

/** 공개 조회 맨 위: 부산항 납품 채권을 세 숫자로. 체인에서 센 값이고 시연 자료는 합성이다. */
export function PortNotesSummary({ notes, calls, pool }: { notes?: NoteX[] | null; calls: number; pool?: PoolView | null }) {
  if (!notes) return null;
  const open = notes.filter((x) => x.status === 'registered' || x.status === 'advanced' || x.status === 'overdue' || x.status === 'disputed');
  const face = open.reduce((s, x) => s + x.face.usd, 0);
  return (
    <section className="card pns" aria-labelledby="pns-h" data-testid="port-notes">
      <div className="pns-head"><h2 id="pns-h">부산항 납품 채권</h2><span className="pns-meta">온체인 기록 <Tag kind="synthetic" /></span></div>
      <dl className="pns-figs">
        <div><dt>열린 채권</dt><dd className="num">{open.length}건</dd></div>
        <div><dt>액면 합계</dt><dd className="num">USD {Math.round(face).toLocaleString('en-US')}</dd></div>
        <div><dt>확정된 기항</dt><dd className="num">{calls}회</dd></div>
      </dl>
      <p className="pns-note">납품 한 건마다 허가서 지문과 수금 기록이 솔라나에 남습니다.{pool ? ` 지금까지 기록된 채권은 ${pool.noteCount}건입니다.` : ''}</p>
    </section>
  );
}
