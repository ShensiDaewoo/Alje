// 시험용: programs/hangjeok/src/{lib.rs,state.rs} 에서 명령의 계정 목록·인자, 계정 배치를 읽는다.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROGRAM_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'programs', 'hangjeok', 'src');
export const read = (f: string) => readFileSync(join(PROGRAM_SRC, f), 'utf8');

function block(src: string, from: number): string {
  const open = src.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(open + 1, i); }
  }
  throw new Error('괄호가 맞지 않는다');
}

export type AccField = { name: string; signer: boolean; writable: boolean; optional: boolean };

/** #[derive(Accounts)] 구조체마다 필드 목록(서명·쓰기 표시) */
export function accountsStructs(src = read('lib.rs')): Record<string, AccField[]> {
  const out: Record<string, AccField[]> = {};
  const re = /#\[derive\(Accounts\)\][^]*?pub struct (\w+)<'info>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const body = block(src, m.index + m[0].length - 1);
    const fields: AccField[] = [];
    let attr = '';
    for (const raw of body.split('\n')) {
      const line = raw.trim();
      if (line.startsWith('#[account(')) { attr = line; continue; }
      if (line.startsWith('///') || line.startsWith('//') || !line) continue;
      const f = line.match(/^pub (\w+): (.+?),?$/);
      if (f) {
        const ty = f[2];
        fields.push({
          name: f[1],
          signer: /^Signer</.test(ty),
          writable: /\b(mut|init|init_if_needed)\b/.test(attr.replace(/^#\[account\(/, '')),
          optional: /^Option</.test(ty),
        });
        attr = '';
      }
    }
    out[m[1]] = fields;
  }
  return out;
}

const SIZES: Record<string, number> = {
  u8: 1, bool: 1, u16: 2, u32: 4, u64: 8, i64: 8, Pubkey: 32, '[Pubkey; 3]': 96, '[Pubkey; 6]': 192, '[u8; 5]': 5, '[u8; 8]': 8, '[u8; 32]': 32, 'Option<i64>': 1, '[i64; 4]': 32, '[u16; 4]': 8,
  // G-021 MonthStat(u32, u64, u64, u64, u32, u64, u32 = 44바이트) 4칸
  '[MonthStat; 4]': 176,
  // G-020 TopEntry([u8; 32], u64 = 40바이트) 8줄
  '[TopEntry; 8]': 320,
};

/** 명령마다 (계정 구조체 이름, 인자 바이트 수) */
export function instructionSigs(src = read('lib.rs'), paramsSize: number, extSize = 0): Record<string, { accounts: string; argBytes: number }> {
  const out: Record<string, { accounts: string; argBytes: number }> = {};
  const mod = src.slice(src.indexOf('pub mod hangjeok'));
  const re = /pub fn (\w+)\(\s*ctx: Context<(\w+)>([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(mod))) {
    const args = m[3].split(',').map((x) => x.trim()).filter(Boolean);
    let bytes = 0;
    for (const a of args) {
      const ty = a.split(':').slice(1).join(':').trim();
      if (ty === 'Params') bytes += paramsSize;
      else if (ty === 'ConfigExt') bytes += extSize;
      else if (SIZES[ty] !== undefined) bytes += SIZES[ty];
      else throw new Error(`모르는 인자 형식 ${ty}`);
    }
    out[m[1]] = { accounts: m[2], argBytes: bytes };
  }
  return out;
}

/** state.rs 의 계정 구조체 필드 형식 순서(Params 는 펼친다) */
export function stateLayouts(src = read('state.rs')): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const re = /pub struct (\w+) \{/g;
  let m: RegExpExecArray | null;
  const raw: Record<string, string[]> = {};
  while ((m = re.exec(src))) {
    const body = block(src, m.index + m[0].length - 1);
    raw[m[1]] = body.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('pub ')).map((l) => l.replace(/^pub \w+: /, '').replace(/,$/, ''));
  }
  // 설정 계정 안의 Params(가운데)와 ConfigExt(맨 끝)는 펼친다
  for (const [name, types] of Object.entries(raw)) out[name] = types.flatMap((t) => (t === 'Params' ? raw.Params : t === 'ConfigExt' ? raw.ConfigExt : [t]));
  return out;
}

export const typeSize = (t: string): number => {
  const s = SIZES[t];
  if (s === undefined) throw new Error(`모르는 필드 형식 ${t}`);
  return s;
};
