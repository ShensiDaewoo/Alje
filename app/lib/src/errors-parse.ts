// errors.rs 의 `#[error_code] pub enum HjError { #[msg("...")] Name, ... }` 를 읽는다.
// 번호는 Anchor 규칙대로 6000 + enum 순서다.
export type ParsedError = { code: string; number: number; message: string };

export const ERROR_OFFSET = 6000;

export function parseErrorsRs(src: string): ParsedError[] {
  const start = src.indexOf('enum HjError');
  if (start < 0) throw new Error('errors.rs 에서 enum HjError 를 찾지 못했다');
  const open = src.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  const body = src.slice(open + 1, end);
  const out: ParsedError[] = [];
  let pendingMsg: string | null = null;
  let docs: string[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const msg = line.match(/^#\[msg\("((?:[^"\\]|\\.)*)"\)\]$/);
    if (msg) { pendingMsg = msg[1].replace(/\\"/g, '"'); continue; }
    const doc = line.match(/^\/\/\/\s?(.*)$/);
    if (doc) { docs.push(doc[1]); continue; }
    if (line.startsWith('//') || line.startsWith('#[')) continue;
    const variant = line.match(/^([A-Z][A-Za-z0-9_]*)\s*,?$/);
    if (variant) {
      out.push({ code: variant[1], number: ERROR_OFFSET + out.length, message: pendingMsg ?? (docs.join(' ') || variant[1]) });
      pendingMsg = null;
      docs = [];
    }
  }
  return out;
}
