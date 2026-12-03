import { useEffect, useRef, type ReactNode } from 'react';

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
  return (
    <dialog ref={ref} className="dlg" aria-labelledby={id} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {open && (
        <>
          <div className="dh"><h2 id={id}>{title}</h2></div>
          <div className="db">{children}</div>
          <div className="df">{footer ?? <button type="button" className="btn secondary" onClick={onClose}>닫기</button>}</div>
        </>
      )}
    </dialog>
  );
}

export function MoneyMove({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <div className="money-move">
      {rows.map(([k, v], i) => <div key={i}><span>{k}</span><b className="num">{v}</b></div>)}
    </div>
  );
}
