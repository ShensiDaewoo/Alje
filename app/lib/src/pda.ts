// 프로그램 주소(PDA). 시드는 programs/hangjeok/src/state.rs 의 SEED_* 와 같다.
import { PublicKey } from '@solana/web3.js';
import { BPF_LOADER_UPGRADEABLE, PROGRAM_ID } from './constants.ts';
import { bytes32, i64 } from './encode.ts';

const find = (...seeds: Buffer[]): PublicKey => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const s = (x: string) => Buffer.from(x);

export const CONFIG = find(s('config'));
export const VAULT = find(s('vault'));
export const RESERVE = find(s('reserve'));
export const FEE = find(s('fee'));
export const SHARE = find(s('share'));
/** 이 프로그램의 프로그램 데이터 계정(업그레이드 로더가 프로그램 ID 하나로 만드는 PDA). initialize 가 업그레이드 권한을 본다(G-015) */
export const PROGRAM_DATA = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], BPF_LOADER_UPGRADEABLE)[0];

export const memberPda = (wallet: PublicKey) => find(s('member'), wallet.toBuffer());
export const sresPda = (supplier: PublicKey) => find(s('sres'), supplier.toBuffer());
export const groupPda = (groupKey: Uint8Array) => find(s('group'), bytes32(groupKey, '그룹 지문'));
export const juniorPda = (owner: PublicKey) => find(s('junior'), owner.toBuffer());
export const permitPda = (permitKey: Uint8Array) => find(s('permit'), bytes32(permitKey, '허가 지문'));
export const pairPda = (supplier: PublicKey, groupKey: Uint8Array) => find(s('pair'), supplier.toBuffer(), bytes32(groupKey, '그룹 지문'));
export const vesselPda = (vesselKey: Uint8Array) => find(s('vessel'), bytes32(vesselKey, '선박 지문'));
export const callPda = (vesselKey: Uint8Array, arrival: number | bigint) => find(s('call'), bytes32(vesselKey, '선박 지문'), i64(arrival));
export const notePda = (fingerprint: Uint8Array) => find(s('note'), bytes32(fingerprint, '채권 지문'));
