import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useIsMobile } from '../lib/useIsMobile';

/** 확인 대화창(브라우저의 dialog: 초점 가두기와 Esc 닫기가 기본으로 된다) */
export function Dialog({ open, title, children, onClose, footer, labelledBy }: {
  open: boolean; title: ReactNode; children: ReactNode; onClose: () => void; footer?: ReactNode; labelledBy?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
    if (!open && d.open) d.close();
  }, [open]);
  const id = labelledBy ?? 'dlg-title';
  // 휴대폰: 아래에서 올라오는 확인 창. 숫자와 상태만 보이고, 설명 글은 「설명 보기」 줄을 눌러 연다
  const mobile = useIsMobile();
  const body = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => { if (!open) setMore(false); }, [open]);
  useEffect(() => { setHasMore(!!mobile && !!open && !!body.current?.querySelector('p, .mm-long')); });
  return (
    <dialog ref={ref} className={mobile ? 'dlg dlg-m' : 'dlg'} aria-labelledby={id} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {open && (
        <>
          <div className="dh"><h2 id={id}>{title}</h2></div>
          <div className={`db${more ? ' more' : ''}`} ref={body}>
            {children}
            {hasMore && <button type="button" className="dlg-more" aria-expanded={more} onClick={() => setMore((x) => !x)}><span>{more ? '설명 접기' : '설명 보기'}</span><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={more ? 'M2.5 7.5L6 4l3.5 3.5' : 'M2.5 4.5L6 8l3.5-3.5'} /></svg></button>}
          </div>
          <div className="df">{footer ?? <button type="button" className="btn secondary" onClick={onClose}>닫기</button>}</div>
        </>
      )}
    </dialog>
  );
}

export function MoneyMove({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <div className="money-move">
      {rows.map(([k, v], i) => <div key={i} className={typeof v === 'string' && v.length > 14 && !/^[−+\-$\d]/.test(v) ? 'mm-long' : undefined}><span>{k}</span><b className="num">{v}</b></div>)}
    </div>
  );
}
