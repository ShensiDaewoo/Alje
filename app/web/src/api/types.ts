// 서버–화면 계약(app/shared/types.ts)을 그대로 다시 내보낸다. 화면이 제안한 선택 칸(PermitFields, NoteX, VesselX,
// Quote, PermitInput 등)은 이제 계약 파일에 함께 있다. 여기에는 화면 안에서만 쓰는 이름과 Api 모양만 둔다.
export * from '@shared/types';
import type {
  BankApplyResult, BankStatementResult, DebtorX, FileInput, FileRef, Health, MatchProposal, MemberOp, NoteDetail, NoteInput,
  NoteActionPath, NoteQuery, NoteX, ParamItem, PermitInput, PermitResult, PoolMoveInput, PoolMoveKind, PoolView, Quote, QuoteQuery,
  RoleX, TxResult, VesselX, ApiError, PermitCheckResult, ReviewInput, ReviewMetrics, SupplementInput,
} from '@shared/types';
import type { DemoScene } from '@shared/types';

export type FileRefX = FileRef;
export type WalletMember = { pubkey: string; roleId: string; label: string; active: boolean; onChain: boolean };
export type HealthX = Health & { demo: Health['demo'] & { mock?: boolean } };

/** 화면이 부르는 API 하나. http(서버)와 mock(이 브라우저 안의 가짜 서버) 둘이 같은 모양이다 */
export interface Api {
  readonly kind: 'http' | 'mock';
  setRole(roleId: string): void;
  health(): Promise<HealthX>;
  roles(): Promise<RoleX[]>;
  pool(): Promise<PoolView>;
  params(): Promise<ParamItem[]>;
  notes(q?: NoteQuery): Promise<NoteX[]>;
  note(fp: string): Promise<NoteDetail>;
  quote(q: QuoteQuery): Promise<Quote>;
  createPermit(input: PermitInput): Promise<PermitResult>;
  registerNote(input: NoteInput): Promise<TxResult>;
  attachFile(fp: string, file: FileInput): Promise<TxResult>;
  act(fp: string, path: NoteActionPath, body?: Record<string, unknown>): Promise<TxResult>;
  bankStatements(csv: string): Promise<BankStatementResult>;
  bankApply(items: MatchProposal[]): Promise<BankApplyResult>;
  vessels(): Promise<VesselX[]>;
  vessel(key: string): Promise<VesselX>;
  attestScreening(key: string, body: { sanctionListed: boolean }): Promise<TxResult>;
  attestPortCall(key: string, body: { arrival: number }): Promise<TxResult>;
  debtors(): Promise<DebtorX[]>;
  debtor(key: string): Promise<DebtorX>;
  poolMove(kind: PoolMoveKind, body: PoolMoveInput): Promise<TxResult>;
  releaseReserve(pubkey: string): Promise<TxResult>;
  members(op: MemberOp): Promise<TxResult>;
  /** 회원 추가: 지갑 공개 키를 업체, 투자자, 후순위 자리로 등록(register_member, 관리자 서명) */
  addMember(input: { wallet: string; roleId: string }): Promise<TxResult>;
  /** 지갑 공개 키로 등록한 회원(역할 목록 밖) */
  walletMembers(): Promise<WalletMember[]>;
  pause(paused: boolean): Promise<TxResult>;
  form7(supplierPubkey: string): Promise<{ filename: string; csv: string }>;
  subscribe(cb: (ev: { type: string; fp?: string }) => void): () => void;
  demoReset(): Promise<{ ok: boolean }>;
  // 심사(체인 밖): 허가 지문 다시 맞추기·점검표·보완 요청·지표
  permitCheck(fp: string, body: { permitNo: string; vesselId: string }): Promise<PermitCheckResult>;
  saveReview(fp: string, body: ReviewInput): Promise<TxResult>;
  requestSupplement(fp: string, body: SupplementInput): Promise<TxResult>;
  answerSupplement(fp: string, id: number, answer: string): Promise<TxResult>;
  reviewMetrics(): Promise<ReviewMetrics>;
  /** 시연 장면(합성선 S-08): 상태 읽기, 준비(fresh 면 원장을 새로 시작) */
  demoScene(): Promise<DemoScene>;
  demoScenePrepare(opts?: { fresh?: boolean }): Promise<DemoScene>;
}

/** GET 실패(서버가 오류 모양을 돌려주거나 닿지 않음) */
export class ApiFailure extends Error {
  error: ApiError;
  status?: number;
  constructor(error: ApiError, status?: number) {
    super(error.message);
    this.error = error;
    this.status = status;
  }
}
