// 모의 서버용 작은 도구. 암호학적 의미는 없다(지문·서명 모양만 흉내 낸다).

/** 문자열에서 64자 hex를 만든다(FNV-1a 여덟 번). 모의 지문용 */
export function hex64(s: string): string {
  let out = '';
  for (let k = 0; k < 8; k++) {
    let h = 0x811c9dc5 ^ (k * 0x9e3779b1);
    const t = k + '|' + s;
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** 시드에서 base58 문자열(공개키 44자, 서명 88자 모양) */
export function base58(seed: string, len: number): string {
  let h = hex64(seed);
  while (h.length < len * 2) h += hex64(h);
  let s = '';
  for (let i = 0; i < len; i++) s += B58[parseInt(h.slice(i * 2, i * 2 + 2), 16) % 58];
  return s;
}

let txCounter = 0;
export function fakeSig(): string {
  txCounter++;
  return base58('tx|' + txCounter + '|' + Date.now() + '|' + Math.random(), 88);
}

export const normName = (s: string) => s.replace(/[\s.,(), ]/g, '').toLowerCase();

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}
