// 표 한 줄 붙여넣기(B-020): 엑셀·CSV 에서 복사한 한 줄로 허가서 일곱 칸을 채운다.
// 탭(엑셀 복사)이나 쉼표(CSV)로 나누고, 열마다 들어갈 칸을 보이며 바꿀 수 있게 한다. 칸마다 검사 결과를 적는다.
// 칸 순서는 업체 장부마다 다르므로 고르게 한다. 들어오는 값은 업체가 적은 값이고 대조 전이다.
import { useMemo, useState } from 'react';
import type { VesselX } from '../../api/types';
import { parseCsvRows } from '../../lib/csv';
import './supplier.css';

export type PasteKey = 'permitNo' | 'bizRegNo' | 'entryNo' | 'vesselName' | 'nationality' | 'totalUsd' | 'masterName';
export const PASTE_FIELDS: { key: PasteKey; no: string; label: string; heads: string[] }[] = [
  { key: 'permitNo', no: '①', label: '신청번호', heads: ['신청번호', '허가번호', '적재허가번호', '적재허가서신청번호', 'permitno', 'permit'] },
  { key: 'bizRegNo', no: '⑥', label: '사업자등록번호', heads: ['사업자등록번호', '사업자번호', 'bizregno', 'bizreg'] },
  { key: 'entryNo', no: '⑨', label: '최종입항신고번호', heads: ['최종입항신고번호', '입항신고번호', 'entryno', 'entry'] },
  { key: 'vesselName', no: '⑩', label: '선명', heads: ['선명', '선박명', '배', 'vessel', 'vesselname'] },
  { key: 'nationality', no: '⑬', label: '국적', heads: ['국적', '선적국', 'nationality', 'flag'] },
  { key: 'totalUsd', no: '', label: '금액합계(US$)', heads: ['금액합계', '금액합계us$', '금액합계usd', '금액', 'totalusd', 'total', 'amount'] },
  { key: 'masterName', no: '', label: '선장 성명', heads: ['선장성명', '선장', '성명', 'master', 'mastername'] },
];
const DEFAULT_ORDER: PasteKey[] = PASTE_FIELDS.map((f) => f.key);
const headKey = (s: string) => s.replace(/[\s_()①⑥⑨⑩⑬.·-]/g, '').toLowerCase();
const num = (s: string) => Number(String(s).replace(/[,$\s]|US\$|USD/gi, ''));

/** 붙여 넣은 글 → 머리글(있으면)과 값 한 줄. 탭이 있으면 탭으로, 없으면 쉼표(CSV 따옴표 처리)로 나눈다 */
export function splitPaste(text: string): { sep: 'tab' | 'comma' | null; head: string[] | null; cells: string[] } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return { sep: null, head: null, cells: [] };
  const sep = lines.some((l) => l.includes('\t')) ? 'tab' : 'comma';
  const split = (l: string) => (sep === 'tab' ? l.split('\t') : parseCsvRows(l)[0] ?? []).map((c) => c.trim());
  const first = split(lines[0]);
  const isHead = first.some((c) => PASTE_FIELDS.some((f) => f.heads.includes(headKey(c))));
  if (isHead && lines.length > 1) return { sep, head: first, cells: split(lines[1]) };
  return { sep, head: null, cells: first };
}

export function matchVessel(q: string, vessels: VesselX[]): VesselX | undefined {
  const k = (s: string) => s.replace(/^합성선\s*/, '').replace(/[\s_-]/g, '').toUpperCase();
  const t = k(q.trim());
  if (!t) return undefined;
  return vessels.find((v) => [v.label, v.name].some((x) => x && k(x) === t));
}

type Check = { level: 'ok' | 'warn' | 'bad'; text: string };
export function checkField(key: PasteKey, v: string, vessels: VesselX[]): Check {
  const s = v.trim();
  if (!s) return { level: 'bad', text: '비었습니다' };
  switch (key) {
    case 'permitNo': return /^\d{4}-\d{3}[A-Z]\d{4}-\d{2}-\d{5}$/.test(s) ? { level: 'ok', text: '서식 모양' } : { level: 'warn', text: '서식 모양(2026-030C0123-01-00042)과 다름 · 막지 않음' };
    case 'bizRegNo': return /^\d{3}-\d{2}-\d{5}/.test(s) ? { level: 'ok', text: '000-00-00000 모양' } : { level: 'warn', text: '000-00-00000 모양이 아님 · 막지 않음' };
    case 'entryNo': return s.replace(/\D/g, '').length === 11 ? { level: 'ok', text: '숫자 11자리' } : { level: 'warn', text: '숫자 11자리가 아님(제출번호 형식은 [미]) · 막지 않음' };
    case 'vesselName': {
      const m = matchVessel(s, vessels);
      if (!vessels.length) return { level: 'warn', text: '배 목록을 읽는 중' };
      return m ? { level: m.sanctionListed ? 'warn' : 'ok', text: m.sanctionListed ? `${m.name} · 제재 명단(등록 거절)` : `${m.name ?? m.label} · 배 목록에 있음` } : { level: 'bad', text: '배 목록에 없는 이름' };
    }
    case 'totalUsd': return num(s) > 0 ? { level: 'ok', text: `$${num(s).toLocaleString('en-US')}` } : { level: 'bad', text: '금액으로 읽을 수 없음' };
    default: return { level: 'ok', text: '적힌 값' };
  }
}

export function PasteRow({ vessels, onApply }: { vessels: VesselX[]; onApply: (vals: Partial<Record<PasteKey, string>>) => void }) {
  const [text, setText] = useState('');
  const [order, setOrder] = useState<(PasteKey | '')[] | null>(null);
  const parsed = useMemo(() => splitPaste(text), [text]);
  // 머리글이 있으면 머리글로, 없으면 기본 순서(일곱 칸)로 맞춘다. 사람이 고친 순서가 있으면 그것을 쓴다
  const auto = useMemo<(PasteKey | '')[]>(() => parsed.cells.map((_, i) => {
    if (parsed.head) return PASTE_FIELDS.find((f) => f.heads.includes(headKey(parsed.head![i] ?? '')))?.key ?? '';
    return DEFAULT_ORDER[i] ?? '';
  }), [parsed]);
  const map = order && order.length === parsed.cells.length ? order : auto;
  const dup = new Set(map.filter((k, i) => k && map.indexOf(k) !== i));
  const missing = PASTE_FIELDS.filter((f) => !map.includes(f.key));
  const checks = parsed.cells.map((c, i) => (map[i] ? checkField(map[i] as PasteKey, c, vessels) : null));
  const bad = checks.filter((c) => c?.level === 'bad').length;
  const setCol = (i: number, k: PasteKey | '') => setOrder(map.map((x, j) => (j === i ? k : x)));
  const apply = () => {
    const vals: Partial<Record<PasteKey, string>> = {};
    parsed.cells.forEach((c, i) => { const k = map[i]; if (k && !dup.has(k)) vals[k] = k === 'totalUsd' && num(c) > 0 ? String(num(c)) : c; });
    onApply(vals);
  };

  return (
    <div className="paste-row" data-testid="paste-row">
      <div className="field">
        <label htmlFor="paste">표 한 줄 붙여넣기 <span className="sub small" style={{ fontWeight: 400 }}>엑셀에서 복사한 한 줄(탭) 또는 CSV 한 줄(쉼표). 머리글 줄을 함께 붙이면 칸 이름으로 맞춥니다</span></label>
        <textarea id="paste" className="input mono" rows={2} value={text} placeholder={'2026-030C0123-01-00042\t000-00-00011\t26111234567\t합성선 S-08\t라이베리아\t8000\tMASTER S-08(합성)'}
          onChange={(e) => { setText(e.target.value); setOrder(null); }} data-testid="paste-input" />
        <span className="help">기본 칸 순서: {PASTE_FIELDS.map((f) => `${f.no}${f.label}`).join(' → ')}. 다르면 아래에서 열마다 고르세요.</span>
      </div>
      {parsed.cells.length > 0 && (
        <div className="paste-map" data-testid="paste-map">
          <div className="paste-meta small sub">
            {parsed.sep === 'tab' ? '탭으로 나눔' : '쉼표로 나눔'} · {parsed.cells.length}열{parsed.head ? ' · 머리글로 칸을 맞춤' : ' · 기본 순서로 맞춤'}
            {order && <button type="button" className="btn small ghost" onClick={() => setOrder(null)}>처음 순서로</button>}
          </div>
          <ol className="paste-cols">
            {parsed.cells.map((c, i) => {
              const ck = checks[i];
              const k = map[i];
              return (
                <li key={i} data-paste-col={i} data-paste-field={k || 'none'}>
                  <span className="col-n">열 {i + 1}{parsed.head?.[i] ? ` · ${parsed.head[i]}` : ''}</span>
                  <code className="col-v" title={c}>{c || '(빈 칸)'}</code>
                  <select className="select" aria-label={`열 ${i + 1}이 들어갈 칸`} value={k} onChange={(e) => setCol(i, e.target.value as PasteKey | '')}>
                    <option value="">넣지 않음</option>
                    {PASTE_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.no}{f.label}</option>)}
                  </select>
                  <span className={`col-chk ${k && dup.has(k) ? 'bad' : ck?.level ?? 'skip'}`}>{k && dup.has(k) ? '같은 칸에 두 열' : ck ? ck.text : '넣지 않음'}</span>
                </li>
              );
            })}
          </ol>
          {missing.length > 0 && <p className="small" style={{ color: 'var(--warn)', margin: '6px 0 0' }}>붙여 넣은 줄에 없는 칸: {missing.map((f) => f.label).join(', ')}. 아래 서식에서 손으로 적습니다.</p>}
          <div className="row between" style={{ marginTop: 10 }}>
            <span className="small sub">{bad ? `확인할 칸 ${bad}개 · 채운 뒤 서식에서 고칩니다` : '모든 칸을 읽었습니다'} · 붙여 넣은 칸은 「가져옴」으로 표시합니다</span>
            <button type="button" className="btn secondary" onClick={apply} disabled={dup.size > 0} data-testid="paste-apply">이 줄로 칸 채우기</button>
          </div>
        </div>
      )}
    </div>
  );
}
