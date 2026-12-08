import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';

export const PROGRAM_ID = new PublicKey('BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t');
/** 업그레이드 로더(BPF Loader Upgradeable). 프로그램 데이터 계정의 주인이다 */
export const BPF_LOADER_UPGRADEABLE = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
/** 달러 토큰과 지분 토큰 모두 Token-2022 */
export const TOKEN = TOKEN_2022_PROGRAM_ID;
export const USD = 1_000_000n;

export const ROLE_SUPPLIER = 1;
export const ROLE_INVESTOR = 2;
export const ROLE_JUNIOR = 3;

export const ST = { REGISTERED: 0, ADVANCED: 1, REPAID: 2, OVERDUE: 3, DISPUTED: 4, DEFAULTED: 5, CANCELLED: 6 } as const;
export const EVIDENCE = { NONE: 0, DOC: 1, MASTER: 2 } as const;
export const FLAG = { UNKNOWN: 0, FAVORED: 1, UNFAVORED: 2 } as const;
/** G-021 새 매입 멈춤 비트(state.rs 의 STOP_*) */
export const STOP = { OVERDUE: 1, DILUTION: 2, COLLECT: 4, NEW_DROP: 8, MIN_NAV: 16 } as const;
export const STOP_LABEL: Record<number, string> = { 1: '연체율', 2: '감액률', 4: '평균 회수 일수', 8: '새 등록 감소', 16: '선순위 순자산' };
/** G-021 통계 칸 길이(30일, 달력 달이 아니다) */
export const MONTH_SECS = 2_592_000;
export const FLAG_LABEL = ['미확인', '우선특권 인정 선적국', '그 밖의 선적국'];

export const NO_GROUP = Buffer.alloc(32);
export const ZERO32 = Buffer.alloc(32);
