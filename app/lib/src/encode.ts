// Anchor 명령 데이터 인코딩(Borsh 리틀엔디언). scripts/flow.mjs 와 같은 방식.
import { createHash } from 'node:crypto';
import type { PublicKey } from '@solana/web3.js';

export const disc = (name: string): Buffer => createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
export const accountDisc = (name: string): Buffer => createHash('sha256').update(`account:${name}`).digest().subarray(0, 8);

export const u8 = (v: number): Buffer => Buffer.from([v & 0xff]);
export const bool = (v: boolean): Buffer => u8(v ? 1 : 0);
export const u16 = (v: number): Buffer => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
export const u32 = (v: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
export const u64 = (v: bigint | number | string): Buffer => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
export const i64 = (v: bigint | number | string): Buffer => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
export const pk = (k: PublicKey): Buffer => k.toBuffer();

export function bytes32(b: Uint8Array | Buffer | string, what = '값'): Buffer {
  const buf = typeof b === 'string' ? Buffer.from(b, 'hex') : Buffer.from(b);
  if (buf.length !== 32) throw new Error(`${what}은 32바이트여야 한다(받은 길이 ${buf.length})`);
  return buf;
}

export const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
export const isZero = (b: Uint8Array): boolean => b.every((x) => x === 0);
export const sha256 = (b: Uint8Array | string): Buffer => createHash('sha256').update(b).digest();
