import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { renderSamplePermit, type Rect, type SampleFields } from '../lib/samplePermit';
import { dataUrlBytes, sha256Hex } from '../lib/sha256';
import { short } from '../lib/format';
import { Tag } from './ui';

export type MaskedImage = { dataUrl: string; sha256: string; width: number; height: number; bytes: number; boxes: number; source: 'photo' | 'sample' };

const MAX = 1400; // 작업 사본의 긴 변(px). 원본은 이 크기로 줄인 사본만 다루고, 줄이기 전 원본은 어디에도 보내지 않는다

/**
 * 허가서 사진 가리기. 사진은 이 브라우저 안에서만 읽고, 검은 상자를 그린 사본만 밖으로 나간다.
 * 끌어서 상자를 그린다. 키보드: 캔버스에 초점을 두고 N(상자 추가), 화살표(옮기기), Shift+화살표(크기), Delete(지우기).
 */
/** 휴대폰 간단 화면이 밖(아래 단추)에서 부르는 동작과, 밖에 알리는 상태 */
export type MaskHandle = { pick: () => void; loadSample: () => void; coverAll: () => void; clear: () => void; confirm: () => Promise<MaskedImage | null> };
export type MaskState = { source: 'photo' | 'sample' | null; boxes: number; uncovered: number; suggest: number };

export const MaskTool = forwardRef<MaskHandle, { sample: SampleFields; onChange: (m: MaskedImage | null) => void; compact?: boolean; onState?: (s: MaskState) => void }>(function MaskTool({ sample, onChange, compact, onState }, ref) {
  const cvRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const [source, setSource] = useState<'photo' | 'sample' | null>(null);
  const [fileName, setFileName] = useState('');
  const [boxes, setBoxes] = useState<Rect[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [suggest, setSuggest] = useState<Rect[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [out, setOut] = useState<MaskedImage | null>(null);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState('');
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const draw = useCallback(() => {
    const cv = cvRef.current, base = baseRef.current;
    if (!cv || !base) return;
    if (cv.width !== base.width || cv.height !== base.height) { cv.width = base.width; cv.height = base.height; }
    const g = cv.getContext('2d')!;
    g.drawImage(base, 0, 0);
    const lw = Math.max(2, Math.round(base.width / 300));
    // 가릴 곳 추천(견본만): 점선 테두리
    g.setLineDash([lw * 4, lw * 3]); g.lineWidth = lw; g.strokeStyle = '#a01f6b';
    suggest.forEach((r) => { if (!boxes.some((b) => covers(b, r))) g.strokeRect(r.x, r.y, r.w, r.h); });
    g.setLineDash([]);
    boxes.forEach((r, i) => {
      g.fillStyle = '#000'; g.fillRect(r.x, r.y, r.w, r.h);
      if (i === sel) { g.strokeStyle = '#e0569f'; g.lineWidth = lw; g.strokeRect(r.x - lw, r.y - lw, r.w + lw * 2, r.h + lw * 2); }
    });
    if (draft) { g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillRect(draft.x, draft.y, draft.w, draft.h); g.strokeStyle = '#e0569f'; g.lineWidth = lw; g.strokeRect(draft.x, draft.y, draft.w, draft.h); }
  }, [boxes, sel, draft, suggest]);

  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => { draw(); }, [draw]);

  // 상자가 바뀌면 "가렸다" 확인을 다시 받는다
  useEffect(() => { setConfirmed(false); setOut(null); onChange(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [boxes, source]);

  const loadCanvas = (c: HTMLCanvasElement, src: 'photo' | 'sample', name: string, sug: Rect[] = []) => {
    baseRef.current = c; setSource(src); setFileName(name); setBoxes([]); setSel(null); setSuggest(sug); setErr('');
    // 다음 그림 틀에서 최신 draw 를 부른다(예전 draw 를 잡아 두면 추천 칸 테두리가 지워진다)
    requestAnimationFrame(() => drawRef.current());
  };

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) { setErr('사진 파일(JPG, PNG)만 가릴 수 있습니다. PDF는 사진으로 찍어 올리세요.'); return; }
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close?.();
      loadCanvas(c, 'photo', f.name);
    } catch { setErr('사진을 읽지 못했습니다. 다른 파일을 고르세요.'); }
  };

  const loadSample = async () => {
    try { await document.fonts?.load('20px "IBM Plex Sans KR"'); } catch { /* 글꼴 없이 그린다 */ }
    const { canvas, sensitive } = renderSamplePermit(sample, { scale: 1 });
    loadCanvas(canvas, 'sample', '합성 견본(적재허가서).png', sensitive);
  };

  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = cvRef.current!; const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!baseRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toCanvas(e);
    drag.current = { ...p, id: e.pointerId };
    setDraft({ x: p.x, y: p.y, w: 0, h: 0 });
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    const p = toCanvas(e);
    setDraft({ x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) });
  };
  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    // 마지막 움직임이 아직 그려지지 않았을 수 있어 놓은 자리에서 다시 잰다(빠르게 끌어도 상자가 남는다)
    const p = toCanvas(e);
    const r: Rect = { x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) };
    setDraft(null);
    const min = Math.max(8, (baseRef.current?.width ?? 1000) / 120);
    if (r && r.w >= min && r.h >= min) { setBoxes((b) => [...b, round(r)]); setSel(boxes.length); }
  };
  const onKey = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const base = baseRef.current; if (!base) return;
    const step = Math.max(4, Math.round(base.width / 100));
    if (e.key === 'n' || e.key === 'N' || e.key === 'Enter') {
      e.preventDefault();
      const w = base.width / 3, h = base.height / 14;
      setBoxes((b) => [...b, round({ x: (base.width - w) / 2, y: (base.height - h) / 2, w, h })]); setSel(boxes.length);
      return;
    }
    if (sel === null) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setBoxes((b) => b.filter((_, i) => i !== sel)); setSel(null); return; }
    const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const v = d[e.key]; if (!v) return;
    e.preventDefault();
    setBoxes((b) => b.map((r, i) => i !== sel ? r : e.shiftKey
      ? round({ ...r, w: Math.max(step, r.w + v[0] * step), h: Math.max(step, r.h + v[1] * step) })
      : round({ ...r, x: r.x + v[0] * step, y: r.y + v[1] * step })));
  };

  const confirm = async (yes: boolean): Promise<MaskedImage | null> => {
    setConfirmed(yes);
    if (!yes || !baseRef.current) { setOut(null); onChange(null); return null; }
    // 보내는 사진: 작업 사본 + 검은 상자만(추천 테두리·선택 표시는 넣지 않는다)
    const base = baseRef.current;
    const c = document.createElement('canvas'); c.width = base.width; c.height = base.height;
    const g = c.getContext('2d')!; g.drawImage(base, 0, 0); g.fillStyle = '#000';
    boxes.forEach((r) => g.fillRect(r.x, r.y, r.w, r.h));
    const dataUrl = c.toDataURL('image/jpeg', 0.82);
    const bytes = dataUrlBytes(dataUrl);
    const m: MaskedImage = { dataUrl, sha256: await sha256Hex(bytes), width: c.width, height: c.height, bytes: bytes.length, boxes: boxes.length, source: source ?? 'photo' };
    setOut(m); onChange(m);
    return m;
  };

  const uncovered = suggest.filter((r) => !boxes.some((b) => covers(b, r))).length;
  useImperativeHandle(ref, () => ({
    pick: () => fileRef.current?.click(),
    loadSample: () => { void loadSample(); },
    coverAll: () => setBoxes((b) => [...b, ...suggest.filter((r) => !b.some((x) => covers(x, r)))]),
    clear: () => { setBoxes([]); setSel(null); },
    confirm: () => (boxes.length ? confirm(true) : Promise.resolve(null)),
  }));
  useEffect(() => { onState?.({ source, boxes: boxes.length, uncovered, suggest: suggest.length }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [source, boxes.length, uncovered, suggest.length]);

  // 휴대폰 간단 화면: 사진 자리 하나만 보인다. 단추는 화면 아래(마법사)에 있다
  if (compact) return (
    <div className="mask-c">
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void loadFile(e.target.files?.[0]); e.target.value = ''; }} aria-label="허가서 사진 파일" />
      {!source
        ? <button type="button" className="mask-c-empty" onClick={() => fileRef.current?.click()}><b>허가서 사진</b><span>눌러서 고르거나 찍습니다</span></button>
        : <div className="mask-stage mask-c-stage"><canvas ref={cvRef} tabIndex={0} aria-label="허가서 사진. 끌어서 가릴 상자를 그립니다" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setDraft(null); }} onKeyDown={onKey} /></div>}
      {err && <p className="sub-err" role="alert">{err}</p>}
    </div>
  );

  return (
    <div className="stack masktool">
      {!source && (
        <div
          className={`dropzone${over ? ' over' : ''}`} role="button" tabIndex={0}
          onClick={() => fileRef.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void loadFile(e.dataTransfer.files?.[0]); }}>
          <b>선장이 서명한 허가서 사진을 고르세요</b>
          <span className="small">끌어다 놓거나 눌러서 고릅니다. 휴대폰에서는 바로 찍을 수 있습니다. 사진은 이 브라우저 밖으로 나가지 않습니다.</span>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void loadFile(e.target.files?.[0]); e.target.value = ''; }} aria-label="허가서 사진 파일" />
      {!source && (
        <div className="row">
          <button type="button" className="btn secondary" onClick={loadSample}>합성 견본으로 해 보기</button>
          <span className="small sub">진짜 서류 대신 가짜 값이 든 그림을 씁니다 <Tag kind="synthetic" /></span>
        </div>
      )}
      {err && <p className="err small" role="alert" style={{ color: 'var(--bad)' }}>{err}</p>}

      {source && (
        <>
          <div className="callout mask-how">
            <div className="t">주민등록번호 칸과 주소 칸을 끌어서 검은 상자로 덮으세요</div>
            <div className="small sub">적재승선자의 두 칸입니다. 매입 금융회사는 그 칸을 받지 않습니다. 키보드: 사진에 초점을 두고 <span className="kbd">N</span> 상자 추가, 화살표로 옮기고 <span className="kbd">Shift</span>+화살표로 크기를 바꿉니다.</div>
          </div>
          <div className="mask-tools">
            <span className="small sub grow"><span className="web-only">{fileName}, 상자 {boxes.length}개{suggest.length ? `, 추천 칸 중 안 가린 것 ${uncovered}개` : ''}</span><span className="m-only">가린 곳 {boxes.length}곳{suggest.length && uncovered ? `, 아직 안 가린 칸 ${uncovered}곳` : ''}</span></span>
            {suggest.length > 0 && uncovered > 0 && <button type="button" className="btn small secondary" onClick={() => setBoxes((b) => [...b, ...suggest.filter((r) => !b.some((x) => covers(x, r)))])}>추천 칸 덮기</button>}
            <button type="button" className="btn small secondary" disabled={!boxes.length} onClick={() => { setBoxes((b) => b.slice(0, -1)); setSel(null); }}>마지막 상자 지우기</button>
            <button type="button" className="btn small ghost" onClick={() => { baseRef.current = null; setSource(null); setBoxes([]); setSuggest([]); }}>다른 사진</button>
          </div>
          <div className="mask-stage">
            <canvas ref={cvRef} tabIndex={0} aria-label="허가서 사진. 끌어서 가릴 상자를 그립니다" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setDraft(null); }} onKeyDown={onKey} />
          </div>
          <div className="mask-note m-only"><b>가린 사본만 전송됩니다.</b><span>가리기 전 사진은 전송하지 않습니다.</span></div>
          <label className="check maskcheck" style={{ padding: '10px 12px', border: '1px solid var(--line-strong)', borderRadius: 'var(--r-s)', background: confirmed ? 'var(--ok-bg)' : 'var(--surface)' }}>
            <input type="checkbox" checked={confirmed} disabled={!boxes.length} onChange={(e) => void confirm(e.target.checked)} data-testid="mask-confirm" />
            <span><b>주민등록번호, 주소 칸을 가렸습니다.</b> 가린 이 사진만 보냅니다.{!boxes.length && <span className="sub"> (상자를 하나 이상 그리면 고를 수 있습니다)</span>}{suggest.length > 0 && uncovered > 0 && <span style={{ color: 'var(--warn)' }}> 추천 칸 {uncovered}개가 아직 드러나 있습니다.</span>}</span>
          </label>
          {out && (
            <div className="row small sub mask-out" aria-live="polite">
              <img src={out.dataUrl} alt="보낼 사진(가린 것)" style={{ width: 64, height: 'auto', border: '1px solid var(--line)', borderRadius: 4 }} />
              <span>보낼 사진: {out.width}×{out.height}px, {(out.bytes / 1024).toFixed(0)}KB, 해시 <code>{short(out.sha256, 10, 6)}</code>. 가리기 전 사진은 보내지 않습니다.</span>
            </div>
          )}
        </>
      )}
    </div>
  );
});

function round(r: Rect): Rect { return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }; }
function covers(b: Rect, r: Rect): boolean {
  // 상자가 칸의 90% 이상을 덮으면 가린 것으로 본다
  const ix = Math.max(0, Math.min(b.x + b.w, r.x + r.w) - Math.max(b.x, r.x));
  const iy = Math.max(0, Math.min(b.y + b.h, r.y + r.h) - Math.max(b.y, r.y));
  return ix * iy >= 0.9 * r.w * r.h;
}
