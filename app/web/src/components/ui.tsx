import type { ReactNode } from 'react';
import { STATUS_LABEL, type ApiError, type Grade, type NoteStatus } from '../api/types';
import type { NoteX } from '../api/types';

export function StatusChip({ status, impaired }: { status: NoteStatus; impaired?: boolean }) {
  const chip = <span className={`chip ${status}`}>{STATUS_LABEL[status]}</span>;
  if (!impaired || (status !== 'advanced' && status !== 'disputed')) return chip;
  return <>{chip}<span className="chip warn" data-impaired title="연체 원금(손상)에 들어갔습니다. 환매 가격에서 뺍니다">손상</span></>;
}

/** 합성 = 합성 자료, 시연 = 시연용, 설계 = 아직 만들지 않음, 체인 = 체인 위 값, 체인 밖 = 앱 서버 저장소 */
export function Tag({ kind, children }: { kind: 'synthetic' | 'demo' | 'design' | 'chain' | 'offchain'; children?: ReactNode }) {
  const text = { synthetic: '합성', demo: '시연', design: '설계', chain: '체인', offchain: '체인 밖' }[kind];
  const title = {
    synthetic: '합성 자료: 실제 배, 회사, 거래가 아닙니다',
    demo: '시연: 실서비스가 아닙니다',
    design: '설계: 아직 만들지 않았습니다',
    chain: '체인 위 계정에 있는 값',
    offchain: '체인 밖(앱 서버 저장소)에 있는 값',
  }[kind];
  return <span className={`tag ${kind}`} title={title}>{children ?? text}</span>;
}

export function GradeBadge({ grade, score }: { grade?: Grade; score?: number }) {
  if (!grade) return <span className="sub">-</span>;
  return (
    <span className="row" style={{ gap: 6, display: 'inline-flex' }}>
      <span className={`grade ${grade}`} aria-label={`${grade}등급`}>{grade}</span>
      {score !== undefined && <span className="num small">{score}점</span>}
    </span>
  );
}

export function ErrorBox({ error, title }: { error: ApiError | null | undefined; title?: string }) {
  if (!error) return null;
  return (
    <div className="errbox" role="alert">
      <div className="t">
        <span>{title ? `${title}: ` : ''}{error.message}</span>
        {error.code && <code>{error.code}{error.number ? `, ${error.number}` : ''}</code>}
      </div>
      {error.hint && <div className="h">다음: {error.hint}</div>}
      {error.logs && error.logs.length > 0 && (
        <details>
          <summary>프로그램 기록 {error.logs.length}줄</summary>
          <pre>{error.logs.slice(-8).join('\n')}</pre>
        </details>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children}</div>;
}

export function Panel({ title, meta, children, className, actions, id }: { title?: ReactNode; meta?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode; id?: string }) {
  return (
    <section className={`panel ${className ?? ''}`} id={id} aria-labelledby={id ? id + '-h' : undefined}>
      {(title || actions) && (
        <div className="ph">
          <div className="stack" style={{ ['--gap' as string]: '2px' }}>
            {title && <h2 id={id ? id + '-h' : undefined}>{title}</h2>}
            {meta && <p>{meta}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className="pb">{children}</div>
    </section>
  );
}

export function Ledger({ children, cols }: { children: ReactNode; cols?: number }) {
  return <div className="ledger" style={cols ? ({ ['--cols' as string]: cols } as React.CSSProperties) : undefined}>{children}</div>;
}
export function Fig({ k, v, d }: { k: ReactNode; v: ReactNode; d?: ReactNode }) {
  return (
    <div className="fig">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {d && <div className="d">{d}</div>}
    </div>
  );
}

/** 채권의 작은 기록: 등록 → 대조 → 선지급 → 상환 → 닫힘 */
export function MiniTrack({ n }: { n: NoteX }) {
  const verified = n.docVotes.length >= 2;
  const stops = ['등록', '대조', '선지급', '닫힘'];
  let reached = 1;
  if (verified) reached = 2;
  if (n.advance.usd > 0) reached = 3;
  if (n.status === 'repaid') reached = 4;
  const bad = n.status === 'overdue' || n.status === 'defaulted' || n.status === 'disputed';
  const label = `${stops.slice(0, reached).join(' → ')}${bad ? `, ${n.status === 'overdue' ? '연체' : n.status === 'defaulted' ? '상각' : '분쟁'}` : ''}`;
  if (n.status === 'cancelled') return <span className="small sub">취소됨</span>;
  return (
    <span className="track" role="img" aria-label={`진행: ${label}`} title={label}>
      {stops.map((s, i) => {
        const on = i < reached;
        const isLast = i === reached - 1;
        let cls = on ? 'on' : '';
        if (isLast && bad) cls = 'bad';
        else if (isLast && n.status === 'repaid') cls = 'end';
        else if (isLast && reached < 4) cls = 'now';
        return (
          <span key={s} style={{ display: 'contents' }}>
            {i > 0 && <i className={i < reached ? 'on' : ''} />}
            <b className={cls} />
          </span>
        );
      })}
    </span>
  );
}

export function Spinner() { return <span className="spin" aria-hidden="true" />; }

export function Loading({ what }: { what?: string }) {
  return <div className="empty" aria-busy="true"><span className="sub">{what ?? '불러오는 중'}…</span></div>;
}
