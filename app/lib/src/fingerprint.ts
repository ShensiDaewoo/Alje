// 지문(HMAC·SHA-256). scripts/flow.mjs, tools/fingerprint.py, programs/alje/src/logic.rs 와 같은 계산.
//   허가 지문 = HMAC-SHA256(등록부 키, 정규화한 "적재허가번호|선박 식별자")
//   채권 지문 = SHA-256(허가 지문 ‖ 줄 번호(u16 리틀엔디언))
//   선박 지문 = HMAC-SHA256(회원 공유 키, "VESSEL|선박 식별자")
//   채무자 그룹 지문 = HMAC-SHA256(회원 공유 키, "GROUP|회사 번호")
// 시연 키는 flow.mjs 와 같은 공개 문자열이다(실제 배포에서는 매입 금융회사만 쥔다).
import { createHash, createHmac } from 'node:crypto';
import { u16 } from './encode.ts';

export const DEMO_MEMBER_KEY = Buffer.from('68616e676a656f6b2d64656d6f2d6d656d6265722d6b6579', 'hex') /* 시연용 고정 키. 기록된 실행과 같은 바이트 */;
export const DEMO_REGISTRY_KEY = Buffer.from('68616e676a656f6b2d64656d6f2d72656769737472792d6b6579', 'hex') /* 시연용 고정 키. 기록된 실행과 같은 바이트 */;

/** 온체인 logic::imo_valid, tools/fingerprint.py imo_valid 와 같은 규칙 */
export function imoValid(imo: number | string): boolean {
  const s = String(imo);
  if (!/^\d{7}$/.test(s)) return false;
  const d = [...s].map(Number);
  const sum = d.slice(0, 6).reduce((acc, c, i) => acc + c * (7 - i), 0);
  return sum % 10 === d[6];
}

/** 허가번호 정규화: 대문자로 바꾸고 숫자·영문 대문자만 남긴다(fingerprint.py normalize, flow.mjs permitKey) */
export const normalizePermitNo = (permitNo: string): string => permitNo.toUpperCase().replace(/[^0-9A-Z]/g, '');

/**
 * 선박 식별자 정규화. IMO 모양(선택적 'IMO' 접두어 + 7자리)이면 숫자만 남긴다(fingerprint.py 와 같다).
 * 그 밖(합성 식별자 SYN-...)은 앞뒤 공백만 뺀 원문 그대로다(flow.mjs 와 같다).
 */
export function normalizeVesselId(id: string): string {
  const t = id.trim();
  const m = t.match(/^(?:IMO)?[\s-]*(\d{7})$/i);
  return m ? m[1] : t;
}

export function permitKey(permitNo: string, vesselId: string, key: Buffer = DEMO_REGISTRY_KEY): Buffer {
  const p = normalizePermitNo(permitNo);
  if (!p) throw new Error('적재허가번호가 비어 있습니다');
  return createHmac('sha256', key).update(`${p}|${normalizeVesselId(vesselId)}`).digest();
}

export function noteFingerprint(permit: Uint8Array, line: number): Buffer {
  if (permit.length !== 32) throw new Error('허가 지문은 32바이트여야 합니다');
  if (!Number.isInteger(line) || line < 0 || line > 0xffff) throw new Error('줄 번호는 0~65535여야 합니다');
  return createHash('sha256').update(Buffer.concat([Buffer.from(permit), u16(line)])).digest();
}

export const vesselKey = (vesselId: string, key: Buffer = DEMO_MEMBER_KEY): Buffer =>
  createHmac('sha256', key).update(`VESSEL|${normalizeVesselId(vesselId)}`).digest();

export const groupKey = (companyNo: string, key: Buffer = DEMO_MEMBER_KEY): Buffer =>
  createHmac('sha256', key).update(`GROUP|${companyNo.trim()}`).digest();

/** 화면에 보이는 허가번호: 끝의 숫자·영문 다섯 자리를 가린다. 예: 2026-030C0123-01-***** */
export function maskPermitNo(permitNo: string): string {
  const chars = [...permitNo.trim()];
  let left = 5;
  for (let i = chars.length - 1; i >= 0 && left > 0; i--) {
    if (/[0-9A-Za-z]/.test(chars[i])) { chars[i] = '*'; left--; }
  }
  return chars.join('');
}

/** 사업자등록번호 가림: 123-45-***** */
export function maskBizNo(biz: string): string {
  const d = biz.replace(/[^0-9]/g, '');
  if (d.length !== 10) return biz ? '*'.repeat(Math.min(biz.length, 10)) : '';
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-*****`;
}
