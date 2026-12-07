// 프로그램 이벤트(emit!) 해독. Anchor 는 거래 로그에 "Program data: <base64>" 한 줄로 남긴다(앞 8바이트 = sha256("event:이름")).
// 배치는 programs/hangjeok/src/events.rs 의 필드 순서(Borsh)다. 지금은 화면이 쓰는 입항 경보 하나만 푼다.
import { createHash } from 'node:crypto';

export const eventDisc = (name: string): Buffer => createHash('sha256').update(`event:${name}`).digest().subarray(0, 8);

/** 연체가 남아 있는 배가 다시 입항해 그 입항이 확정됐다(attest_port_call) */
export type ArrivalAlertEvent = { vesselKey: Buffer; arrival: bigint; overdueOpen: number; outstanding: bigint };

const ARRIVAL_ALERT = eventDisc('ArrivalAlert');

/** 로그에서 ArrivalAlert 이벤트를 모두 꺼낸다 */
export function arrivalAlertsFromLogs(logs: string[]): ArrivalAlertEvent[] {
  const out: ArrivalAlertEvent[] = [];
  for (const line of logs) {
    const m = /^Program data: (.+)$/.exec(line.trim());
    if (!m) continue;
    let b: Buffer;
    try { b = Buffer.from(m[1], 'base64'); } catch { continue; }
    if (b.length < 8 + 32 + 8 + 4 + 8 || !b.subarray(0, 8).equals(ARRIVAL_ALERT)) continue;
    out.push({ vesselKey: Buffer.from(b.subarray(8, 40)), arrival: b.readBigInt64LE(40), overdueOpen: b.readUInt32LE(48), outstanding: b.readBigUInt64LE(52) });
  }
  return out;
}

/** 시험용: 같은 배치로 "Program data:" 한 줄을 만든다 */
export function encodeArrivalAlertLog(e: ArrivalAlertEvent): string {
  const b = Buffer.alloc(60);
  ARRIVAL_ALERT.copy(b, 0);
  Buffer.from(e.vesselKey).copy(b, 8);
  b.writeBigInt64LE(e.arrival, 40);
  b.writeUInt32LE(e.overdueOpen, 48);
  b.writeBigUInt64LE(e.outstanding, 52);
  return `Program data: ${b.toString('base64')}`;
}
