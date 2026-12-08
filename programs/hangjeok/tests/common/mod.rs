//! 통합 테스트 공용 도구.
//!
//! 프로그램을 SBF로 굽지 않고 네이티브로 실행한다(solana-program-test의 builtin 방식).
//! Anchor 1.2가 쓰는 solana-sysvar 3.x와 테스트 프레임워크가 쓰는 5.x는 시스템 호출 창구가
//! 서로 다른 전역 변수라서, 3.x 쪽 창구를 5.x로 넘겨주는 다리를 여기서 등록한다.
#![allow(dead_code)]

use anchor_lang::prelude::{AccountInfo, AccountMeta, ProgramError, Pubkey};
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::token_2022::spl_token_2022;
use hangjeok::state::*;
use solana_keypair::Keypair;
use solana_program_test::*;
use solana_signer::Signer;
use solana_transaction::Transaction;

pub const DAY: i64 = 86_400;
pub const USDC: u64 = 1_000_000;
/// 2026-12-09 00:00:00 UTC
pub const T0: i64 = 1_796_774_400;

// ───────────── 시스템 호출 다리 (3.x → 5.x) ─────────────

struct Bridge;

impl solana_sysvar_v3::program_stubs::SyscallStubs for Bridge {
    fn sol_log(&self, message: &str) {
        solana_sysvar_v5::program_stubs::sol_log(message)
    }
    fn sol_log_data(&self, fields: &[&[u8]]) {
        solana_sysvar_v5::program_stubs::sol_log_data(fields)
    }
    fn sol_invoke_signed(
        &self,
        ix: &Instruction,
        account_infos: &[AccountInfo],
        signers_seeds: &[&[&[u8]]],
    ) -> std::result::Result<(), ProgramError> {
        let ix4 = solana_instruction_v4::Instruction {
            program_id: ix.program_id.to_bytes().into(),
            accounts: ix
                .accounts
                .iter()
                .map(|m| solana_instruction_v4::AccountMeta {
                    pubkey: m.pubkey.to_bytes().into(),
                    is_signer: m.is_signer,
                    is_writable: m.is_writable,
                })
                .collect(),
            data: ix.data.clone(),
        };
        solana_sysvar_v5::program_stubs::sol_invoke_signed(&ix4, account_infos, signers_seeds)
    }
    fn sol_get_rent_sysvar(&self, var_addr: *mut u8) -> u64 {
        unsafe { *(var_addr as *mut solana_rent_v3::Rent) = solana_rent_v3::Rent::default() };
        0
    }
    fn sol_get_clock_sysvar(&self, var_addr: *mut u8) -> u64 {
        // Clock은 3.x와 4.x가 같은 repr(C) 배치(u64·i64 다섯 칸)다.
        solana_program_test::sol_get_clock_sysvar(var_addr)
    }
    fn sol_get_stack_height(&self) -> u64 {
        solana_sysvar_v5::program_stubs::sol_get_stack_height()
    }
    fn sol_set_return_data(&self, data: &[u8]) {
        solana_sysvar_v5::program_stubs::sol_set_return_data(data)
    }
}

fn entry(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> std::result::Result<(), ProgramError> {
    // 테스트 전용: 네이티브 실행기와 Anchor 진입점의 수명 표기를 맞춘다.
    let pid: &'static Pubkey = Box::leak(Box::new(*program_id));
    let data: &'static [u8] = Box::leak(data.to_vec().into_boxed_slice());
    let accounts = unsafe { std::mem::transmute::<&[AccountInfo<'_>], &'static [AccountInfo<'static>]>(accounts) };
    hangjeok::entry(pid, accounts, data)
}

// ───────────── 주소 ─────────────

pub fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &hangjeok::ID).0
}
pub fn config_pda() -> Pubkey { pda(&[SEED_CONFIG]) }
/// 이 프로그램의 프로그램 데이터 계정 주소(업그레이드 로더가 프로그램 ID 하나로 만드는 PDA, G-015)
pub fn program_data_pda() -> Pubkey {
    Pubkey::find_program_address(&[hangjeok::ID.as_ref()], &anchor_lang::solana_program::bpf_loader_upgradeable::ID).0
}

/// 업그레이드 로더의 프로그램 데이터 계정 머리(45바이트 중 권한까지)를 만든다. `authority`가 None이면 권한을 고정한 상태다.
/// 시험 틀은 프로그램을 업그레이드 로더로 올리지 않으므로(네이티브 builtin, 바이트코드는 옛 로더) 이 계정을 직접 넣는다.
pub fn program_data_bytes(authority: Option<Pubkey>) -> Vec<u8> {
    let mut d = vec![3u8, 0, 0, 0]; // UpgradeableLoaderState::ProgramData
    d.extend_from_slice(&0u64.to_le_bytes()); // slot
    match authority {
        Some(a) => {
            d.push(1);
            d.extend_from_slice(a.as_ref());
        }
        None => d.push(0),
    }
    d
}
pub fn vault_pda() -> Pubkey { pda(&[SEED_VAULT]) }
pub fn reserve_pda() -> Pubkey { pda(&[SEED_RESERVE]) }
pub fn fee_pda() -> Pubkey { pda(&[SEED_FEE]) }
pub fn share_pda() -> Pubkey { pda(&[SEED_SHARE]) }
pub fn member_pda(w: &Pubkey) -> Pubkey { pda(&[SEED_MEMBER, w.as_ref()]) }
/// 테스트용 선박 지문. 실제로는 회원 공유 키로 만든 HMAC이다(tools/fingerprint.py).
pub fn vkey(imo: u32) -> [u8; 32] {
    let mut k = [0u8; 32];
    for (i, b) in k.iter_mut().enumerate() {
        *b = imo.to_le_bytes()[i % 4] ^ (i as u8).wrapping_mul(31);
    }
    k
}
pub fn vessel_pda(imo: u32) -> Pubkey { pda(&[SEED_VESSEL, &vkey(imo)]) }
pub fn call_pda(imo: u32, arrival: i64) -> Pubkey { pda(&[SEED_CALL, &vkey(imo), &arrival.to_le_bytes()]) }
pub fn sres_pda(supplier: &Pubkey) -> Pubkey { pda(&[SEED_SRES, supplier.as_ref()]) }
pub fn group_pda(g: &[u8; 32]) -> Pubkey { pda(&[SEED_GROUP, g]) }
pub fn junior_pda(w: &Pubkey) -> Pubkey { pda(&[SEED_JUNIOR, w.as_ref()]) }
/// 시험용 채무자 그룹 지문
/// 7회차 P4 G-024: 시험 전부를 수익 적립을 켠 채로 다시 돌릴 때 쓰는 환경 변수(초). 없으면 끔
pub fn income_lock_env() -> Option<u32> {
    std::env::var("HANGJEOK_INCOME_LOCK").ok().and_then(|v| v.parse().ok()).filter(|s| *s > 0)
}

pub fn gkey(n: u8) -> [u8; 32] { [n.wrapping_mul(31).wrapping_add(1); 32] }
pub fn note_pda(fp: &[u8; 32]) -> Pubkey { pda(&[SEED_NOTE, fp]) }
pub fn token_program() -> Pubkey { spl_token_2022::ID }

pub fn permit_pda(k: &[u8; 32]) -> Pubkey { pda(&[SEED_PERMIT, k]) }
/// 공급업체–채무자 쌍의 거래 기록
pub fn pair_pda(supplier: &Pubkey, g: &[u8; 32]) -> Pubkey { pda(&[SEED_PAIR, supplier.as_ref(), g]) }

/// 시험용 채권 번호 n이 가리키는 (허가 지문, 줄 번호).
/// 127까지는 허가 한 건에 채권 하나(줄 1)다. 128부터는 여덟 개씩 한 허가 건의 줄 1~8이다(`line_no`로 만든다).
pub fn permit_of(n: u8) -> ([u8; 32], u16) {
    if n < 128 { ([n; 32], 1) } else { ([128 + (n - 128) / 8; 32], ((n - 128) % 8) as u16 + 1) }
}
/// 여러 줄짜리 허가 건 p(0~15)의 line번째 줄(1~8)을 가리키는 시험용 채권 번호
pub fn line_no(p: u8, line: u8) -> u8 { 128 + p * 8 + (line - 1) }
/// 채권 지문 = sha256(허가 지문 ‖ 줄 번호). 실제 허가 지문은 등록부 비밀키로 만든 HMAC이다(tools/fingerprint.py).
pub fn fp(n: u8) -> [u8; 32] {
    let (k, line) = permit_of(n);
    hangjeok::logic::note_fingerprint(&k, line)
}

pub fn default_params() -> Params {
    Params {
        min_tenor_secs: 7 * 86_400,
        max_tenor_secs: 180 * 86_400,
        grace_secs: 5 * 86_400,
        writeoff_secs: 90 * 86_400,
        screening_max_age_secs: 30 * 86_400,
        max_stay_secs: 14 * 86_400,
        register_window_secs: 14 * 86_400,
        protocol_fee_share_bps: 3_000,
        reserve_bps: 100,
        vessel_cap_bps: 10_000,
        doc_only_haircut_bps: 1_000,
        flag_haircut_bps: 500,
        owner_haircut_bps: 500,
        min_calls_for_advance: 1,
        supplier_hold_bps: 0,
        supplier_cap_bps: 10_000,
        recurrence_window_secs: 365 * 86_400,
        min_call_gap_secs: 6 * 3_600,
        fee_period_secs: 60 * 86_400,
        group_cap_bps: 10_000,
        junior_min_bps: 0,
        // 기존 시험의 숫자가 바뀌지 않게 0으로 둔다. 운영 권장값은 500이다(검증기 흐름과 debtor.rs의 시험이 500으로 돈다).
        unknown_debtor_haircut_bps: 0,
        // 첫 거래 규칙은 기본으로 끈다(기존 시험의 흐름이 바뀌지 않게). 검증기 흐름은 1로 돈다
        min_paid_deals_before_advance: 0,
        // 기존 시험에서는 어느 자리든 입항·출항 확정에 들어갈 수 있다. 검증기 흐름은 0번 자리(공개 입항 기록 대조)만 둔다
        port_attestor_mask: 0b111,
        // 처음 조건(A 1.2%, B 1.8%, C 2.5%). 검증기 흐름은 낮춘 조건으로 돈다
        fee_tier_bps: [120, 180, 250, 0],
        // 돈 낼 회사를 확인하지 못한 송장도 사는 설정(기존 시험의 흐름이 바뀌지 않게). 검증기 흐름(관문 2 설정)은 켠다
        require_confirmed_debtor: false,
        // 은행 수수료 허용폭은 기본으로 끈다(기존 시험의 숫자가 바뀌지 않게). 검증기 흐름은 30으로 돈다
        bank_charge_max: 0,
        posting_lag_secs: 0,
    }
}

// ───────────── 환경 ─────────────

pub struct Env {
    pub ctx: ProgramTestContext,
    pub admin: Keypair,
    pub att: [Keypair; 3],
    pub mint: Keypair,
    pub now: i64,
}

pub type TxResult = std::result::Result<(), BanksClientError>;

/// 실패한 트랜잭션에서 프로그램 오류 코드를 꺼낸다.
pub fn err_code(r: &TxResult) -> Option<u32> {
    let s = format!("{:?}", r.as_ref().err()?);
    let i = s.find("Custom(")? + 7;
    s[i..].split(')').next()?.parse().ok()
}

pub fn assert_err(r: TxResult, e: hangjeok::errors::HjError) {
    let want = 6000 + e as u32;
    assert_eq!(err_code(&r), Some(want), "기대한 오류 {want}, 실제 {r:?}");
}

impl Env {
    /// 프로그램과 시험용 달러 토큰만 준비한다.
    pub async fn bare() -> Self {
        // HANGJEOK_SBF=1이면 target/deploy/hangjeok.so(실제 바이트코드)를 가상머신에서 돌린다.
        // 없으면 네이티브로 실행한다(Solana 도구 없이 cargo test만으로 돈다).
        let pt = if std::env::var("HANGJEOK_SBF").is_ok() {
            let mut pt = ProgramTest::new("hangjeok", hangjeok::ID, None);
            pt.prefer_bpf(true);
            pt
        } else {
            let mut pt = ProgramTest::new("hangjeok", hangjeok::ID, processor!(entry));
            pt.prefer_bpf(false);
            pt
        };
        let ctx = pt.start_with_context().await;
        solana_sysvar_v3::program_stubs::set_syscall_stubs(Box::new(Bridge));
        let admin = Keypair::new();
        let att = [Keypair::new(), Keypair::new(), Keypair::new()];
        let mint = Keypair::new();
        let mut e = Env { ctx, admin, att, mint, now: T0 };
        e.set_time(T0).await;
        // 업그레이드 권한은 관리자 키(배포한 키가 곧 초기화하는 키, G-015)
        let admin_pk = e.admin.pubkey();
        e.put_account(program_data_pda(), program_data_bytes(Some(admin_pk)), anchor_lang::solana_program::bpf_loader_upgradeable::ID);
        let payer = e.ctx.payer.pubkey();
        let mut fund = vec![e.admin.pubkey()];
        fund.extend(e.att.iter().map(|k| k.pubkey()));
        for k in fund {
            e.send(&[transfer_sol(&payer, &k, 10_000_000_000)], &[]).await.unwrap();
        }
        let rent = e.ctx.banks_client.get_rent().await.unwrap().minimum_balance(82);
        let mint_pk = e.mint.pubkey();
        let admin_pk = e.admin.pubkey();
        let ixs = [
            create_account(&payer, &mint_pk, rent, 82, &token_program()),
            spl_token_2022::instruction::initialize_mint2(&token_program(), &mint_pk, &admin_pk, None, 6).unwrap(),
        ];
        let mint_kp = e.mint.insecure_clone();
        e.send(&ixs, &[&mint_kp]).await.unwrap();
        e
    }

    /// 설정·풀까지 끝낸 상태. 검증 키 3개 중 2개 합의.
    pub async fn new() -> Self {
        Self::with_params(default_params()).await
    }

    pub async fn with_params(p: Params) -> Self {
        let mut e = Self::bare().await;
        e.initialize(p).await.unwrap();
        // 7회차 P4 G-024 켬·끔 두 벌: HANGJEOK_INCOME_LOCK=<초>면 추가 설정 없이 만드는 시험도 수익 적립을 켠 채로 돈다
        if let Some(secs) = income_lock_env() {
            e.init_config_ext(ConfigExt { income_unlock_secs: secs, ..Default::default() }).await.unwrap();
        }
        e.init_pool().await.unwrap();
        e
    }

    /// 설정 계정을 만든다(달러 토큰은 `self.mint`).
    pub async fn initialize(&mut self, p: Params) -> TxResult {
        let mint = self.mint.pubkey();
        self.initialize_with_mint(p, mint).await
    }

    pub async fn initialize_with_mint(&mut self, p: Params, mint: Pubkey) -> TxResult {
        let admin = self.admin.insecure_clone();
        let attestors = [self.att[0].pubkey(), self.att[1].pubkey(), self.att[2].pubkey()];
        let ix = ix(
            hangjeok::accounts::Initialize {
                admin: admin.pubkey(),
                config: config_pda(),
                mint,
                system_program: anchor_lang::system_program::ID,
                program_data: program_data_pda(),
            },
            hangjeok::instruction::Initialize { attestors, threshold: 2, port_code: *b"KRPUS", params: p },
        );
        self.send(&[ix], &[&admin]).await
    }

    /// 금고 3개와 지분 민트를 만든다.
    pub async fn init_pool(&mut self) -> TxResult {
        let admin = self.admin.insecure_clone();
        let ix = ix2(
            hangjeok::accounts::InitPool {
                admin: admin.pubkey(),
                config: config_pda(),
                mint: self.mint.pubkey(),
                vault: vault_pda(),
                reserve_vault: reserve_pda(),
                fee_vault: fee_pda(),
                share_mint: share_pda(),
                token_program: token_program(),
                share_token_program: spl_token_2022::ID,
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::InitPool {},
        );
        self.send(&[ix], &[&admin]).await
    }

    pub async fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> TxResult {
        let bh = self.ctx.banks_client.get_latest_blockhash().await.unwrap();
        let payer = self.ctx.payer.insecure_clone();
        let mut all: Vec<&Keypair> = vec![&payer];
        all.extend_from_slice(signers);
        // 같은 내용의 트랜잭션이 중복 처리로 걸러지지 않게 메모 대신 계산 한도 값을 바꿔 넣는다.
        let tx = Transaction::new_signed_with_payer(ixs, Some(&payer.pubkey()), &all, bh);
        self.ctx.banks_client.process_transaction(tx).await
    }

    /// 로그까지 돌려받는다(이벤트 확인용).
    pub async fn send_logs(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> (TxResult, Vec<String>) {
        let bh = self.ctx.banks_client.get_latest_blockhash().await.unwrap();
        let payer = self.ctx.payer.insecure_clone();
        let mut all: Vec<&Keypair> = vec![&payer];
        all.extend_from_slice(signers);
        let tx = Transaction::new_signed_with_payer(ixs, Some(&payer.pubkey()), &all, bh);
        let r = self.ctx.banks_client.process_transaction_with_metadata(tx).await.unwrap();
        let logs = r.metadata.map(|m| m.log_messages).unwrap_or_default();
        (r.result.map_err(BanksClientError::TransactionError), logs)
    }

    pub async fn set_time(&mut self, t: i64) {
        let mut c: solana_clock_v4::Clock = self.ctx.banks_client.get_sysvar().await.unwrap();
        c.unix_timestamp = t;
        self.ctx.set_sysvar(&c);
        self.now = t;
    }

    pub async fn advance_days(&mut self, d: i64) {
        let t = self.now + d * DAY;
        self.set_time(t).await;
    }

    pub async fn data(&mut self, k: Pubkey) -> Vec<u8> {
        self.ctx.banks_client.get_account(k).await.unwrap().expect("계정 없음").data
    }

    pub async fn load<T: AccountDeserialize>(&mut self, k: Pubkey) -> T {
        let d = self.data(k).await;
        T::try_deserialize(&mut &d[..]).unwrap()
    }

    /// 계정을 통째로 넣는다(시험 틀이 만들 수 없는 계정: 업그레이드 로더의 프로그램 데이터 계정 등).
    pub fn put_account(&mut self, k: Pubkey, data: Vec<u8>, owner: Pubkey) {
        let acc = solana_account::Account { lamports: 1_000_000_000, data, owner: owner.to_bytes().into(), executable: false, rent_epoch: 0 };
        self.ctx.set_account(&k, &solana_account::AccountSharedData::from(acc));
    }

    /// 계정 값을 직접 바꿔 쓴다. 지금 규칙으로는 만들 수 없는 옛 상태(규칙이 생기기 전에 기록된 채권 등)를 흉내 낼 때만 쓴다.
    pub async fn overwrite<T: anchor_lang::AccountSerialize>(&mut self, k: Pubkey, v: &T) {
        let mut acc = self.ctx.banks_client.get_account(k).await.unwrap().expect("계정 없음");
        let mut data = Vec::new();
        v.try_serialize(&mut data).unwrap();
        assert!(data.len() <= acc.data.len());
        acc.data[..data.len()].copy_from_slice(&data);
        self.ctx.set_account(&k, &solana_account::AccountSharedData::from(acc));
    }

    pub async fn config(&mut self) -> Config { self.load(config_pda()).await }
    pub async fn vessel(&mut self, imo: u32) -> Vessel { self.load(vessel_pda(imo)).await }
    pub async fn note(&mut self, n: u8) -> Note { self.load(note_pda(&fp(n))).await }
    /// 지문으로 채권을 읽는다(등록부 비밀키로 만든 실제 형식의 지문을 쓰는 시험용)
    pub async fn note_fp(&mut self, f: [u8; 32]) -> Note { self.load(note_pda(&f)).await }
    pub async fn note_of(&mut self, n: u8) -> Note { self.note(n).await }
    pub async fn sres(&mut self, supplier: &Pubkey) -> SupplierReserve { self.load(sres_pda(supplier)).await }
    pub async fn group(&mut self, g: &[u8; 32]) -> Group { self.load(group_pda(g)).await }
    /// 채권 n이 붙은 허가 건
    pub async fn permit(&mut self, n: u8) -> Permit { self.load(permit_pda(&permit_of(n).0)).await }
    pub async fn pair(&mut self, supplier: &Pubkey, g: &[u8; 32]) -> PairRecord { self.load(pair_pda(supplier, g)).await }

    pub async fn balance(&mut self, token_account: Pubkey) -> u64 {
        let d = self.data(token_account).await;
        u64::from_le_bytes(d[64..72].try_into().unwrap())
    }

    pub async fn supply(&mut self, mint: Pubkey) -> u64 {
        let d = self.data(mint).await;
        u64::from_le_bytes(d[36..44].try_into().unwrap())
    }

    /// 지갑 하나와 그 지갑의 달러 계좌(잔액 포함)를 만든다.
    pub async fn wallet(&mut self, usdc: u64) -> (Keypair, Pubkey) {
        let w = Keypair::new();
        let payer = self.ctx.payer.pubkey();
        self.send(&[transfer_sol(&payer, &w.pubkey(), 2_000_000_000)], &[]).await.unwrap();
        let mint = self.mint.pubkey();
        let ta = self.token_account(&w.pubkey(), &mint).await;
        if usdc > 0 {
            let admin = self.admin.insecure_clone();
            let ix = spl_token_2022::instruction::mint_to(&token_program(), &mint, &ta, &admin.pubkey(), &[], usdc).unwrap();
            self.send(&[ix], &[&admin]).await.unwrap();
        }
        (w, ta)
    }

    /// 시험용 달러를 임의 계좌에 찍어 넣는다(준비금 선납 등).
    pub async fn mint_to(&mut self, token_account: &Pubkey, amount: u64) {
        let admin = self.admin.insecure_clone();
        let mint = self.mint.pubkey();
        let ix = spl_token_2022::instruction::mint_to(&token_program(), &mint, token_account, &admin.pubkey(), &[], amount).unwrap();
        self.send(&[ix], &[&admin]).await.unwrap();
    }

    pub async fn token_account(&mut self, owner: &Pubkey, mint: &Pubkey) -> Pubkey {
        let acc = Keypair::new();
        let payer = self.ctx.payer.pubkey();
        let rent = self.ctx.banks_client.get_rent().await.unwrap().minimum_balance(165);
        let ixs = [
            create_account(&payer, &acc.pubkey(), rent, 165, &token_program()),
            spl_token_2022::instruction::initialize_account3(&token_program(), &acc.pubkey(), mint, owner).unwrap(),
        ];
        self.send(&ixs, &[&acc]).await.unwrap();
        acc.pubkey()
    }

    // ── 프로그램 명령 ──

    pub async fn member(&mut self, wallet: &Pubkey, role: u8) -> TxResult {
        let admin = self.admin.insecure_clone();
        let i = ix(
            hangjeok::accounts::RegisterMember {
                admin: admin.pubkey(),
                config: config_pda(),
                member: member_pda(wallet),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::RegisterMember { wallet: *wallet, role, id_hash: [7; 32] },
        );
        self.send(&[i], &[&admin]).await
    }

    pub async fn open_vessel(&mut self, imo: u32) -> TxResult {
        let a = self.att[0].insecure_clone();
        self.open_vessel_by(&a, imo).await
    }

    pub async fn open_vessel_by(&mut self, a: &Keypair, imo: u32) -> TxResult {
        let i = ix(
            hangjeok::accounts::OpenVessel {
                attestor: a.pubkey(),
                config: config_pda(),
                vessel: vessel_pda(imo),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::OpenVessel { vessel_key: vkey(imo) },
        );
        self.send(&[i], &[a]).await
    }

    pub async fn screen(&mut self, who: usize, imo: u32, listed: bool) -> TxResult {
        self.screen_flag(who, imo, listed, FLAG_FAVORED).await
    }

    pub async fn screen_flag(&mut self, who: usize, imo: u32, listed: bool, flag_tier: u8) -> TxResult {
        let a = self.att[who].insecure_clone();
        let as_of = self.now;
        self.screen_full(&a, imo, listed, as_of, flag_tier).await
    }

    pub async fn screen_by(&mut self, a: &Keypair, imo: u32, listed: bool, as_of: i64) -> TxResult {
        self.screen_full(a, imo, listed, as_of, FLAG_FAVORED).await
    }

    pub async fn screen_full(&mut self, a: &Keypair, imo: u32, listed: bool, as_of: i64, flag_tier: u8) -> TxResult {
        self.screen_group(a, imo, listed, as_of, flag_tier, [0; 32]).await
    }

    pub async fn screen_group(&mut self, a: &Keypair, imo: u32, listed: bool, as_of: i64, flag_tier: u8, group_key: [u8; 32]) -> TxResult {
        let i = ix(
            hangjeok::accounts::AttestVessel { attestor: a.pubkey(), config: config_pda(), vessel: vessel_pda(imo) },
            hangjeok::instruction::AttestScreening { listed, list_hash: [9; 32], as_of, flag_tier, group_key },
        );
        self.send(&[i], &[a]).await
    }

    pub fn port_call_ix(&self, who: usize, imo: u32, arrival: i64) -> Instruction {
        ix(
            hangjeok::accounts::AttestPortCall {
                attestor: self.att[who].pubkey(),
                config: config_pda(),
                vessel: vessel_pda(imo),
                port_call: call_pda(imo, arrival),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::AttestPortCall { vessel_key: vkey(imo), arrival },
        )
    }

    pub async fn port_call(&mut self, who: usize, imo: u32, arrival: i64) -> TxResult {
        let a = self.att[who].insecure_clone();
        let i = self.port_call_ix(who, imo, arrival);
        self.send(&[i], &[&a]).await
    }

    pub async fn depart(&mut self, who: usize, imo: u32, arrival: i64, departure: i64) -> TxResult {
        let a = self.att[who].insecure_clone();
        let i = ix(
            hangjeok::accounts::AttestDeparture { attestor: a.pubkey(), config: config_pda(), port_call: call_pda(imo, arrival) },
            hangjeok::instruction::AttestDeparture { departure },
        );
        self.send(&[i], &[&a]).await
    }

    /// 검증자 두 곳이 같은 선장 키에 서명한다.
    pub async fn enroll_master(&mut self, imo: u32, arrival: i64, master: &Pubkey) -> TxResult {
        self.enroll_master_by(0, imo, arrival, master).await?;
        self.enroll_master_by(1, imo, arrival, master).await
    }

    pub async fn enroll_master_by(&mut self, who: usize, imo: u32, arrival: i64, master: &Pubkey) -> TxResult {
        let a = self.att[who].insecure_clone();
        let i = ix(
            hangjeok::accounts::AttestDeparture { attestor: a.pubkey(), config: config_pda(), port_call: call_pda(imo, arrival) },
            hangjeok::instruction::EnrollMasterKey { master_key: *master },
        );
        self.send(&[i], &[&a]).await
    }

    /// 선박을 열고, 제재 심사와 입항을 검증자 2곳이 증명한 상태로 만든다.
    pub async fn vessel_in_port(&mut self, imo: u32) -> i64 {
        let arrival = self.now - DAY;
        self.open_vessel(imo).await.unwrap();
        self.screen(0, imo, false).await.unwrap();
        self.screen(1, imo, false).await.unwrap();
        self.port_call(0, imo, arrival).await.unwrap();
        self.port_call(1, imo, arrival).await.unwrap();
        arrival
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn register(&mut self, sup: &Keypair, n: u8, imo: u32, arrival: i64, face: u64, delivery: i64, due: i64) -> TxResult {
        self.register_with(sup, n, imo, arrival, face, delivery, due, true).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn register_with(&mut self, sup: &Keypair, n: u8, imo: u32, arrival: i64, face: u64, delivery: i64, due: i64, owner_ordered: bool) -> TxResult {
        self.register_full(sup, n, imo, arrival, face, delivery, due, owner_ordered, [0; 32]).await
    }

    /// 납품은 지금, 만기는 60일 뒤, 발주 회사(채무자) 지문을 적어 등록한다.
    pub async fn register_debtor(&mut self, sup: &Keypair, n: u8, imo: u32, arrival: i64, face: u64, debtor_key: [u8; 32]) -> TxResult {
        let (d, due) = (self.now, self.now + 60 * DAY);
        self.register_full(sup, n, imo, arrival, face, d, due, true, debtor_key).await
    }

    /// 허가 한 건에 채권 하나(허가서 금액합계 = 액면)로 등록한다.
    #[allow(clippy::too_many_arguments)]
    pub async fn register_full(&mut self, sup: &Keypair, n: u8, imo: u32, arrival: i64, face: u64, delivery: i64, due: i64, owner_ordered: bool, debtor_key: [u8; 32]) -> TxResult {
        let (permit_key, line) = permit_of(n);
        self.register_raw(sup, fp(n), permit_key, line, face, imo, arrival, face, delivery, due, owner_ordered, debtor_key).await
    }

    /// 여러 줄짜리 허가 건의 한 줄을 등록한다(납품은 지금, 만기는 `due_days`일 뒤). n은 `line_no`로 만든다.
    #[allow(clippy::too_many_arguments)]
    pub async fn register_line(&mut self, sup: &Keypair, n: u8, imo: u32, arrival: i64, face: u64, permit_total: u64, due_days: i64, debtor_key: [u8; 32]) -> TxResult {
        let (permit_key, line) = permit_of(n);
        let (d, due) = (self.now, self.now + due_days * DAY);
        self.register_raw(sup, fp(n), permit_key, line, permit_total, imo, arrival, face, d, due, true, debtor_key).await
    }

    /// 지문·허가 지문·줄 번호·금액합계를 그대로 넘긴다(맞지 않는 조합이 거절되는지 볼 때 쓴다).
    #[allow(clippy::too_many_arguments)]
    pub async fn register_raw(&mut self, sup: &Keypair, fingerprint: [u8; 32], permit_key: [u8; 32], line: u16, permit_total: u64, imo: u32, arrival: i64, face: u64, delivery: i64, due: i64, owner_ordered: bool, debtor_key: [u8; 32]) -> TxResult {
        let i = ix(
            hangjeok::accounts::RegisterNote {
                supplier: sup.pubkey(),
                member: member_pda(&sup.pubkey()),
                config: config_pda(),
                vessel: vessel_pda(imo),
                port_call: call_pda(imo, arrival),
                supplier_reserve: sres_pda(&sup.pubkey()),
                note: note_pda(&fingerprint),
                permit: permit_pda(&permit_key),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::RegisterNote { fingerprint, permit_key, line, permit_total, face, delivery_ts: delivery, due_ts: due, doc_hash: [3; 32], owner_ordered, debtor_key },
        );
        self.send(&[i], &[sup]).await
    }

    /// 납품은 지금, 만기는 60일 뒤.
    pub async fn register60(&mut self, sup: &Keypair, n: u8, imo: u32, arrival: i64, face: u64) -> TxResult {
        let (d, due) = (self.now, self.now + 60 * DAY);
        self.register(sup, n, imo, arrival, face, d, due).await
    }

    pub async fn countersign(&mut self, master: &Keypair, n: u8, imo: u32, arrival: i64) -> TxResult {
        self.countersign_fp(master, fp(n), imo, arrival).await
    }

    pub async fn countersign_fp(&mut self, master: &Keypair, f: [u8; 32], imo: u32, arrival: i64) -> TxResult {
        let i = ix(
            hangjeok::accounts::CountersignNote {
                master: master.pubkey(),
                config: config_pda(),
                port_call: call_pda(imo, arrival),
                note: note_pda(&f),
            },
            hangjeok::instruction::CountersignNote {},
        );
        self.send(&[i], &[master]).await
    }

    /// 인수증을 붙이고 검증자 두 곳이 원본과 대조한다(서류 증빙 완성).
    pub async fn receipt(&mut self, sup: &Keypair, n: u8) -> TxResult {
        self.attach_receipt(sup, n, [5; 32]).await?;
        self.verify_doc(0, n).await?;
        self.verify_doc(1, n).await
    }

    /// 공급업체가 인수증 해시만 붙인다(아직 증빙 아님).
    pub async fn attach_receipt(&mut self, sup: &Keypair, n: u8, hash: [u8; 32]) -> TxResult {
        self.attach_receipt_fp(sup, fp(n), hash).await
    }

    pub async fn attach_receipt_fp(&mut self, sup: &Keypair, f: [u8; 32], hash: [u8; 32]) -> TxResult {
        let i = ix(
            hangjeok::accounts::AttachReceipt { supplier: sup.pubkey(), note: note_pda(&f) },
            hangjeok::instruction::AttachReceipt { receipt_hash: hash },
        );
        self.send(&[i], &[sup]).await
    }

    pub async fn verify_doc(&mut self, who: usize, n: u8) -> TxResult {
        let a = self.att[who].insecure_clone();
        self.verify_doc_by(&a, n).await
    }

    pub async fn verify_doc_by(&mut self, a: &Keypair, n: u8) -> TxResult {
        self.verify_doc_fp(a, fp(n)).await
    }

    pub async fn verify_doc_fp(&mut self, a: &Keypair, f: [u8; 32]) -> TxResult {
        let i = ix(
            hangjeok::accounts::VerifyDocument { attestor: a.pubkey(), config: config_pda(), note: note_pda(&f) },
            hangjeok::instruction::VerifyDocument {},
        );
        self.send(&[i], &[a]).await
    }

    fn pool_accounts(&self, inv: &Pubkey, inv_token: &Pubkey, inv_share: &Pubkey) -> hangjeok::accounts::PoolMove {
        hangjeok::accounts::PoolMove {
            investor: *inv,
            member: member_pda(inv),
            config: config_pda(),
            mint: self.mint.pubkey(),
            share_mint: share_pda(),
            vault: vault_pda(),
            investor_token: *inv_token,
            investor_share: *inv_share,
            token_program: token_program(),
            share_token_program: spl_token_2022::ID,
        }
    }

    /// 관리자가 회원을 켜거나 끈다. 투자자를 끌 때는 지분 계좌를 넘긴다.
    pub async fn set_member_active(&mut self, wallet: &Pubkey, active: bool, share: Option<Pubkey>) -> TxResult {
        let admin = self.admin.insecure_clone();
        let i = ix(
            hangjeok::accounts::SetMemberActive {
                admin: admin.pubkey(),
                config: config_pda(),
                member: member_pda(wallet),
                share_mint: share.map(|_| share_pda()),
                investor_share: share,
                share_token_program: share.map(|_| spl_token_2022::ID),
            },
            hangjeok::instruction::SetMemberActive { active },
        );
        self.send(&[i], &[&admin]).await
    }

    pub async fn approve_investor(&mut self, inv_share: &Pubkey, owner: &Pubkey, approved: bool) -> TxResult {
        let admin = self.admin.insecure_clone();
        let i = ix2(
            hangjeok::accounts::SetInvestorApproved {
                admin: admin.pubkey(),
                config: config_pda(),
                member: member_pda(owner),
                share_mint: share_pda(),
                investor_share: *inv_share,
                share_token_program: spl_token_2022::ID,
            },
            hangjeok::instruction::SetInvestorApproved { approved },
        );
        self.send(&[i], &[&admin]).await
    }

    /// 지분 계좌를 소유자 고정 확장과 함께 만든다(지갑 주소별 기본 계좌와 같은 성질). 만들어진 직후에는 동결 상태다.
    pub async fn share_account(&mut self, owner: &Pubkey) -> Pubkey {
        use anchor_spl::token_2022::spl_token_2022::extension::ExtensionType;
        let acc = Keypair::new();
        let payer = self.ctx.payer.pubkey();
        let len = ExtensionType::try_calculate_account_len::<spl_token_2022::state::Account>(&[ExtensionType::ImmutableOwner]).unwrap();
        let rent = self.ctx.banks_client.get_rent().await.unwrap().minimum_balance(len);
        let ixs = [
            create_account(&payer, &acc.pubkey(), rent, len as u64, &token_program()),
            spl_token_2022::instruction::initialize_immutable_owner(&token_program(), &acc.pubkey()).unwrap(),
            spl_token_2022::instruction::initialize_account3(&token_program(), &acc.pubkey(), &share_pda(), owner).unwrap(),
        ];
        self.send(&ixs, &[&acc]).await.unwrap();
        acc.pubkey()
    }

    /// 소유자 고정이 없는 지분 계좌(승인이 거절돼야 한다)
    pub async fn plain_share_account(&mut self, owner: &Pubkey) -> Pubkey {
        self.token_account(owner, &share_pda()).await
    }

    pub async fn deposit(&mut self, inv: &Keypair, inv_token: &Pubkey, inv_share: &Pubkey, amount: u64) -> TxResult {
        let i = ix2(self.pool_accounts(&inv.pubkey(), inv_token, inv_share), hangjeok::instruction::Deposit { amount });
        self.send(&[i], &[inv]).await
    }

    pub async fn withdraw(&mut self, inv: &Keypair, inv_token: &Pubkey, inv_share: &Pubkey, shares: u64) -> TxResult {
        let i = ix2(self.pool_accounts(&inv.pubkey(), inv_token, inv_share), hangjeok::instruction::Withdraw { shares });
        self.send(&[i], &[inv]).await
    }

    /// 투자자 한 명을 만들어 예치까지 한다. (지갑, 달러 계좌, 지분 계좌)
    pub async fn investor(&mut self, amount: u64) -> (Keypair, Pubkey, Pubkey) {
        let (inv, ta) = self.wallet(amount).await;
        self.member(&inv.pubkey(), ROLE_INVESTOR).await.unwrap();
        let share = self.share_account(&inv.pubkey()).await;
        self.approve_investor(&share, &inv.pubkey(), true).await.unwrap();
        self.deposit(&inv, &ta, &share, amount).await.unwrap();
        (inv, ta, share)
    }

    /// 공급자 한 명을 만든다. (지갑, 달러 계좌)
    pub async fn supplier(&mut self) -> (Keypair, Pubkey) {
        let (s, ta) = self.wallet(0).await;
        self.member(&s.pubkey(), ROLE_SUPPLIER).await.unwrap();
        (s, ta)
    }

    /// 선지급에 쓰일 채무자 그룹: 검증자가 확인한 발주 회사가 있으면 그 회사, 없으면 배의 확정 그룹.
    pub async fn debtor_group_of(&mut self, n: u8, imo: u32) -> [u8; 32] {
        self.debtor_group_fp(fp(n), imo).await
    }

    pub async fn debtor_group_fp(&mut self, f: [u8; 32], imo: u32) -> [u8; 32] {
        let nt = self.note_fp(f).await;
        if nt.debtor_confirmed && nt.debtor_key != [0; 32] { nt.debtor_key } else { self.vessel(imo).await.confirmed_group }
    }

    pub async fn advance(&mut self, sup: &Keypair, sup_token: &Pubkey, n: u8, imo: u32) -> TxResult {
        self.advance_fp(sup, sup_token, fp(n), imo).await
    }

    pub async fn advance_fp(&mut self, sup: &Keypair, sup_token: &Pubkey, f: [u8; 32], imo: u32) -> TxResult {
        let g = self.debtor_group_fp(f, imo).await;
        self.advance_in_group_fp(sup, sup_token, f, imo, &g).await
    }

    /// 그룹 계정을 직접 골라 선지급을 시도한다(맞지 않는 그룹 계정은 거절돼야 한다).
    pub async fn advance_in_group(&mut self, sup: &Keypair, sup_token: &Pubkey, n: u8, imo: u32, g: &[u8; 32]) -> TxResult {
        self.advance_in_group_fp(sup, sup_token, fp(n), imo, g).await
    }

    pub async fn advance_in_group_fp(&mut self, sup: &Keypair, sup_token: &Pubkey, f: [u8; 32], imo: u32, g: &[u8; 32]) -> TxResult {
        let i = ix2(
            hangjeok::accounts::Advance {
                supplier: sup.pubkey(),
                member: member_pda(&sup.pubkey()),
                config: config_pda(),
                vessel: vessel_pda(imo),
                note: note_pda(&f),
                supplier_reserve: sres_pda(&sup.pubkey()),
                group: group_pda(g),
                pair: pair_pda(&sup.pubkey(), g),
                mint: self.mint.pubkey(),
                vault: vault_pda(),
                reserve_vault: reserve_pda(),
                supplier_token: *sup_token,
                token_program: token_program(),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::Advance {},
        );
        self.send(&[i], &[sup]).await
    }

    /// 매입 금융회사(관리자)의 달러 계좌(잔액 포함). 상환은 관리자만 넣는다: 은행 입금 내역에서 송금인(채무자)을 맞춘 뒤
    /// 이 계좌에서 금고로 넣는다. 시험의 상환은 모두 이 계좌에서 나간다(변수 이름 owner는 돈을 낸 쪽을 가리킨다).
    pub async fn admin_wallet(&mut self, usdc: u64) -> (Keypair, Pubkey) {
        let admin = self.admin.insecure_clone();
        let mint = self.mint.pubkey();
        let ta = self.token_account(&admin.pubkey(), &mint).await;
        if usdc > 0 {
            self.mint_to(&ta, usdc).await;
        }
        (admin, ta)
    }

    /// 상환. 은행 입금일은 지금(시험 시계), 송금 참조 해시는 고정값.
    pub async fn repay(&mut self, payer: &Keypair, payer_token: &Pubkey, sup_token: &Pubkey, n: u8, imo: u32, amount: u64) -> TxResult {
        let paid_on = self.now;
        self.repay_on(payer, payer_token, sup_token, n, imo, amount, paid_on).await
    }

    /// 은행 입금일을 정해 상환한다.
    #[allow(clippy::too_many_arguments)]
    pub async fn repay_on(&mut self, payer: &Keypair, payer_token: &Pubkey, sup_token: &Pubkey, n: u8, imo: u32, amount: u64, paid_on: i64) -> TxResult {
        self.repay_fp(payer, payer_token, sup_token, fp(n), imo, amount, paid_on).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn repay_fp(&mut self, payer: &Keypair, payer_token: &Pubkey, sup_token: &Pubkey, f: [u8; 32], imo: u32, amount: u64, paid_on: i64) -> TxResult {
        self.repay_charge_fp(payer, payer_token, sup_token, f, imo, amount, paid_on, 0).await
    }

    /// 마지막 입금에 중계·수취 은행 수수료로 빠진 부족분을 적어 상환한다(입금일은 지금).
    #[allow(clippy::too_many_arguments)]
    pub async fn repay_with_charge(&mut self, payer: &Keypair, payer_token: &Pubkey, sup_token: &Pubkey, n: u8, imo: u32, amount: u64, bank_charge: u64) -> TxResult {
        let paid_on = self.now;
        self.repay_charge_fp(payer, payer_token, sup_token, fp(n), imo, amount, paid_on, bank_charge).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn repay_charge_fp(&mut self, payer: &Keypair, payer_token: &Pubkey, sup_token: &Pubkey, f: [u8; 32], imo: u32, amount: u64, paid_on: i64, bank_charge: u64) -> TxResult {
        let nt = self.note_fp(f).await;
        let (note_supplier, g) = (nt.supplier, nt.group_key);
        let i = ix2(
            hangjeok::accounts::RepayNote {
                payer: payer.pubkey(),
                config: config_pda(),
                vessel: vessel_pda(imo),
                note: note_pda(&f),
                supplier_reserve: sres_pda(&note_supplier),
                group: group_pda(&g),
                pair: pair_pda(&note_supplier, &g),
                mint: self.mint.pubkey(),
                payer_token: *payer_token,
                vault: vault_pda(),
                reserve_vault: reserve_pda(),
                fee_vault: fee_pda(),
                supplier_token: *sup_token,
                token_program: token_program(),
            },
            hangjeok::instruction::RepayNote { amount, paid_on, remit_ref: [7; 32], bank_charge },
        );
        self.send(&[i], &[payer]).await
    }

    pub async fn record_payment(&mut self, sup: &Keypair, n: u8, imo: u32, amount: u64) -> TxResult {
        self.record_payment_fp(sup, fp(n), imo, amount).await
    }

    pub async fn record_payment_fp(&mut self, sup: &Keypair, f: [u8; 32], imo: u32, amount: u64) -> TxResult {
        let note_supplier = self.note_fp(f).await.supplier;
        let g = self.debtor_group_fp(f, imo).await;
        let i = ix(
            hangjeok::accounts::RecordPayment {
                supplier: sup.pubkey(),
                config: config_pda(),
                vessel: vessel_pda(imo),
                note: note_pda(&f),
                supplier_reserve: sres_pda(&note_supplier),
                pair: pair_pda(&note_supplier, &g),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::RecordPayment { amount },
        );
        self.send(&[i], &[sup]).await
    }

    /// 검증자 한 곳이 금융을 쓰지 않은 채권의 은행 입금을 확인했다고 서명한다(쌍은 수금 신고 때 정해진다).
    pub async fn attest_paid(&mut self, who: usize, n: u8) -> TxResult {
        self.attest_paid_fp(who, fp(n)).await
    }

    pub async fn attest_paid_fp(&mut self, who: usize, f: [u8; 32]) -> TxResult {
        self.attest_paid_meta(who, f, None).await
    }

    /// 연체로 표시된 뒤 신고된 줄: 배 계정(쓰기 가능)을 계정 목록 끝에 붙여 서명한다(정족수가 모이면 미결 연체가 빠진다)
    pub async fn attest_paid_with_vessel(&mut self, who: usize, n: u8, imo: u32) -> TxResult {
        self.attest_paid_meta(who, fp(n), Some(vessel_pda(imo))).await
    }

    async fn attest_paid_meta(&mut self, who: usize, f: [u8; 32], vessel: Option<Pubkey>) -> TxResult {
        let a = self.att[who].insecure_clone();
        let nt = self.note_fp(f).await;
        let mut i = ix(
            hangjeok::accounts::AttestPaid {
                attestor: a.pubkey(),
                config: config_pda(),
                note: note_pda(&f),
                pair: pair_pda(&nt.supplier, &nt.group_key),
            },
            hangjeok::instruction::AttestPaid {},
        );
        if let Some(v) = vessel {
            i.accounts.push(AccountMeta::new(v, false));
        }
        self.send(&[i], &[&a]).await
    }

    /// 선지급한 채권이면 그 채권의 채무자 그룹 계정, 아니면 없음.
    async fn group_of_financed(&mut self, n: u8) -> Option<Pubkey> {
        let nt = self.note_of(n).await;
        (nt.advance > 0).then(|| group_pda(&nt.group_key))
    }

    pub async fn mark_overdue(&mut self, n: u8, imo: u32) -> TxResult {
        let group = self.group_of_financed(n).await;
        self.mark_overdue_with(n, imo, group).await
    }

    /// 그룹 계정을 직접 골라(또는 빼고) 연체 표시를 시도한다. 표시하는 사람은 수수료를 내는 아무 지갑이다.
    pub async fn mark_overdue_with(&mut self, n: u8, imo: u32, group: Option<Pubkey>) -> TxResult {
        let payer = self.ctx.payer.insecure_clone();
        self.mark_overdue_as(&payer, n, imo, group).await
    }

    /// 정해진 사람(관리자나 다른 지갑)이 연체 표시를 시도한다.
    pub async fn mark_overdue_by(&mut self, who: &Keypair, n: u8, imo: u32) -> TxResult {
        let group = self.group_of_financed(n).await;
        self.mark_overdue_as(who, n, imo, group).await
    }

    async fn mark_overdue_as(&mut self, who: &Keypair, n: u8, imo: u32, group: Option<Pubkey>) -> TxResult {
        let i = ix(
            hangjeok::accounts::MarkOverdue {
                caller: who.pubkey(),
                config: config_pda(),
                vessel: vessel_pda(imo),
                note: note_pda(&fp(n)),
                group,
            },
            hangjeok::instruction::MarkOverdue {},
        );
        if who.pubkey() == self.ctx.payer.pubkey() {
            self.send(&[i], &[]).await
        } else {
            self.send(&[i], &[who]).await
        }
    }

    /// 검증자 두 곳(2번, 0번)이 분쟁 제기에 서명한다.
    pub async fn open_dispute(&mut self, n: u8, imo: u32) -> TxResult {
        self.open_dispute_by(2, n, imo).await?;
        self.open_dispute_by(0, n, imo).await
    }

    /// 설정 계정을 쓰기 가능으로 넘긴다: 정족수를 채우는 서명이 선지급한 채권을 그 자리에서 연체 원금에 넣는다(6회차 G1).
    pub async fn open_dispute_by(&mut self, who: usize, n: u8, imo: u32) -> TxResult {
        self.open_dispute_meta(who, n, imo, true).await
    }

    /// 계정 목록(IDL)대로 설정 계정을 읽기 전용으로 넘긴다(기존 클라이언트). 연체 원금은 `mark_overdue`로 따로 넣는다.
    pub async fn open_dispute_readonly_by(&mut self, who: usize, n: u8, imo: u32) -> TxResult {
        self.open_dispute_meta(who, n, imo, false).await
    }

    async fn open_dispute_meta(&mut self, who: usize, n: u8, imo: u32, config_writable: bool) -> TxResult {
        let a = self.att[who].insecure_clone();
        let group = self.group_of_financed(n).await;
        let mut i = ix(
            hangjeok::accounts::OpenDispute { attestor: a.pubkey(), config: config_pda(), vessel: vessel_pda(imo), note: note_pda(&fp(n)), group },
            hangjeok::instruction::OpenDispute {},
        );
        i.accounts[1].is_writable = config_writable;
        self.send(&[i], &[&a]).await
    }

    /// 채권을 닫는 세 명령이 함께 쓰는 계정 묶음. 공급자 달러 계좌는 채권에서 찾지 않고 받아 온다.
    /// 허가 건 계정은 이의 판정에서만 넘긴다(취소되면 배정액이 줄어든다).
    async fn close_accounts(&mut self, authority: &Pubkey, n: u8, imo: u32, sup_token: &Pubkey, with_permit: bool) -> hangjeok::accounts::CloseNote {
        let nt = self.note_of(n).await;
        let (note_supplier, g) = (nt.supplier, nt.group_key);
        hangjeok::accounts::CloseNote {
            authority: *authority,
            config: config_pda(),
            vessel: vessel_pda(imo),
            note: note_pda(&fp(n)),
            supplier_reserve: sres_pda(&note_supplier),
            group: group_pda(&g),
            mint: self.mint.pubkey(),
            vault: vault_pda(),
            reserve_vault: reserve_pda(),
            fee_vault: fee_pda(),
            supplier_token: *sup_token,
            token_program: token_program(),
            permit: with_permit.then(|| permit_pda(&nt.permit_key)),
        }
    }

    pub async fn resolve_dispute(&mut self, n: u8, imo: u32, sup_token: &Pubkey, upheld: bool) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.resolve_dispute_by(&admin, n, imo, sup_token, upheld).await
    }

    pub async fn resolve_dispute_by(&mut self, who: &Keypair, n: u8, imo: u32, sup_token: &Pubkey, upheld: bool) -> TxResult {
        let acc = self.close_accounts(&who.pubkey(), n, imo, sup_token, true).await;
        self.send(&[ix2(acc, hangjeok::instruction::ResolveDispute { upheld })], &[who]).await
    }

    /// 허가 건 계정을 빼고 이의 인용을 시도한다(거절돼야 한다).
    pub async fn uphold_dispute_without_permit(&mut self, n: u8, imo: u32, sup_token: &Pubkey) -> TxResult {
        let admin = self.admin.insecure_clone();
        let acc = self.close_accounts(&admin.pubkey(), n, imo, sup_token, false).await;
        self.send(&[ix2(acc, hangjeok::instruction::ResolveDispute { upheld: true })], &[&admin]).await
    }

    /// 관리자가 선지급 전 채권을 취소한다.
    pub async fn cancel_unadvanced(&mut self, n: u8) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.cancel_unadvanced_by(&admin, n).await
    }

    pub async fn cancel_unadvanced_by(&mut self, who: &Keypair, n: u8) -> TxResult {
        self.cancel_unadvanced_fp(who, fp(n)).await
    }

    pub async fn cancel_unadvanced_fp(&mut self, who: &Keypair, f: [u8; 32]) -> TxResult {
        let acc = self.unadvanced_accounts(who, f).await;
        self.send(&[ix2(acc, hangjeok::instruction::CancelUnadvanced {})], &[who]).await
    }

    async fn unadvanced_accounts(&mut self, who: &Keypair, f: [u8; 32]) -> hangjeok::accounts::CancelUnadvanced {
        let nt = self.note_fp(f).await;
        hangjeok::accounts::CancelUnadvanced {
            authority: who.pubkey(),
            config: config_pda(),
            vessel: pda(&[SEED_VESSEL, &nt.vessel_key]),
            note: note_pda(&f),
            supplier_reserve: sres_pda(&nt.supplier),
            permit: permit_pda(&nt.permit_key),
        }
    }

    /// 관리자가 선지급 전 줄의 분쟁을 기각한다(분쟁 전 상태로 되돌린다).
    pub async fn dismiss_unadvanced_dispute(&mut self, n: u8) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.dismiss_unadvanced_dispute_by(&admin, n).await
    }

    pub async fn dismiss_unadvanced_dispute_by(&mut self, who: &Keypair, n: u8) -> TxResult {
        let acc = self.unadvanced_accounts(who, fp(n)).await;
        self.send(&[ix2(acc, hangjeok::instruction::DismissUnadvancedDispute {})], &[who]).await
    }

    pub async fn settle_short(&mut self, n: u8, imo: u32, sup_token: &Pubkey) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.settle_short_by(&admin, n, imo, sup_token).await
    }

    pub async fn settle_short_by(&mut self, who: &Keypair, n: u8, imo: u32, sup_token: &Pubkey) -> TxResult {
        let acc = self.close_accounts(&who.pubkey(), n, imo, sup_token, false).await;
        self.send(&[ix2(acc, hangjeok::instruction::SettleShort {})], &[who]).await
    }

    /// 상각은 관리자가 부른다.
    pub async fn write_off(&mut self, n: u8, imo: u32, sup_token: &Pubkey) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.write_off_by(&admin, n, imo, sup_token).await
    }

    pub async fn write_off_by(&mut self, who: &Keypair, n: u8, imo: u32, sup_token: &Pubkey) -> TxResult {
        let acc = self.close_accounts(&who.pubkey(), n, imo, sup_token, false).await;
        self.send(&[ix2(acc, hangjeok::instruction::WriteOff {})], &[who]).await
    }

    pub async fn admin_ix(&mut self, who: &Keypair, data: impl InstructionData) -> TxResult {
        let i = ix(hangjeok::accounts::AdminOnly { admin: who.pubkey(), config: config_pda() }, data);
        self.send(&[i], &[who]).await
    }

    /// 후순위 회원 한 명을 만들어 예치까지 한다. (지갑, 달러 계좌)
    pub async fn junior(&mut self, amount: u64) -> (Keypair, Pubkey) {
        let (j, ta) = self.wallet(amount).await;
        self.member(&j.pubkey(), ROLE_JUNIOR).await.unwrap();
        if amount > 0 {
            self.junior_move(&j, &ta, amount, true).await.unwrap();
        }
        (j, ta)
    }

    pub async fn junior_move(&mut self, j: &Keypair, ta: &Pubkey, amount: u64, deposit: bool) -> TxResult {
        let acc = hangjeok::accounts::JuniorMove {
            provider: j.pubkey(),
            member: member_pda(&j.pubkey()),
            config: config_pda(),
            position: junior_pda(&j.pubkey()),
            mint: self.mint.pubkey(),
            reserve_vault: reserve_pda(),
            provider_token: *ta,
            token_program: token_program(),
            system_program: anchor_lang::system_program::ID,
        };
        let i = if deposit {
            ix2(acc, hangjeok::instruction::JuniorDeposit { amount })
        } else {
            ix2(acc, hangjeok::instruction::JuniorWithdraw { shares: amount })
        };
        self.send(&[i], &[j]).await
    }

    /// 값이 0인 지분 정리(누구나 부른다. 서명자 계정이 없어 수수료 내는 쪽만 서명한다). 후순위 위치 주인, 선순위 지분 계좌 중
    /// 넘긴 것만 정리한다
    pub async fn write_down(&mut self, junior_owner: Option<Pubkey>, holder_share: Option<Pubkey>) -> TxResult {
        let senior = holder_share.is_some();
        let i = ix2(
            hangjeok::accounts::WriteDownWorthless {
                config: config_pda(),
                position: junior_owner.map(|o| junior_pda(&o)),
                share_mint: senior.then(share_pda),
                holder_share,
                share_token_program: senior.then_some(spl_token_2022::ID),
            },
            hangjeok::instruction::WriteDownWorthless {},
        );
        self.send(&[i], &[]).await
    }

    pub async fn set_paused(&mut self, paused: bool) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.admin_ix(&admin, hangjeok::instruction::SetPaused { paused }).await
    }
}

pub fn ix(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction { program_id: hangjeok::ID, accounts: accounts.to_account_metas(None), data: data.data() }
}

/// 계정 구조체가 큰 명령용. `ix`와 같다.
pub fn ix2(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    ix(accounts, data)
}

pub fn create_account(from: &Pubkey, new: &Pubkey, lamports: u64, space: u64, owner: &Pubkey) -> Instruction {
    let mut data = vec![0u8; 4];
    data.extend_from_slice(&lamports.to_le_bytes());
    data.extend_from_slice(&space.to_le_bytes());
    data.extend_from_slice(owner.as_ref());
    Instruction {
        program_id: anchor_lang::system_program::ID,
        accounts: vec![AccountMeta::new(*from, true), AccountMeta::new(*new, true)],
        data,
    }
}

pub fn transfer_sol(from: &Pubkey, to: &Pubkey, lamports: u64) -> Instruction {
    let mut data = vec![2u8, 0, 0, 0];
    data.extend_from_slice(&lamports.to_le_bytes());
    Instruction {
        program_id: anchor_lang::system_program::ID,
        accounts: vec![AccountMeta::new(*from, true), AccountMeta::new(*to, false)],
        data,
    }
}

impl Env {
    pub async fn release_hold(&mut self, sup: &Keypair, sup_token: &Pubkey) -> TxResult {
        let i = ix2(
            hangjeok::accounts::ReleaseSupplierReserve {
                supplier: sup.pubkey(),
                config: config_pda(),
                supplier_reserve: sres_pda(&sup.pubkey()),
                mint: self.mint.pubkey(),
                reserve_vault: reserve_pda(),
                supplier_token: *sup_token,
                token_program: token_program(),
            },
            hangjeok::instruction::ReleaseSupplierReserve {},
        );
        self.send(&[i], &[sup]).await
    }

    /// 한 선박을 열고 제재 심사와 입항을 증명하되, 선적국 등급을 지정한다.
    pub async fn vessel_in_port_flag(&mut self, imo: u32, flag_tier: u8) -> i64 {
        let arrival = self.now - DAY;
        self.open_vessel(imo).await.unwrap();
        self.screen_flag(0, imo, false, flag_tier).await.unwrap();
        self.screen_flag(1, imo, false, flag_tier).await.unwrap();
        self.port_call(0, imo, arrival).await.unwrap();
        self.port_call(1, imo, arrival).await.unwrap();
        arrival
    }
}

// ───────────── 7회차 추가 설정(P1) ─────────────

impl Env {
    /// 설정 → 추가 설정 → 풀 순서로 만든 상태.
    pub async fn with_ext(p: Params, ext: ConfigExt) -> Self {
        let mut e = Self::bare().await;
        e.initialize(p).await.unwrap();
        let ext = match income_lock_env() {
            Some(secs) if ext.income_unlock_secs == 0 => ConfigExt { income_unlock_secs: secs, ..ext },
            _ => ext,
        };
        e.init_config_ext(ext).await.unwrap();
        e.init_pool().await.unwrap();
        e
    }

    pub async fn init_config_ext(&mut self, ext: ConfigExt) -> TxResult {
        let admin = self.admin.insecure_clone();
        self.init_config_ext_by(&admin, ext).await
    }

    pub async fn init_config_ext_by(&mut self, who: &Keypair, ext: ConfigExt) -> TxResult {
        self.admin_ix(who, hangjeok::instruction::InitConfigExt { ext }).await
    }

    /// 검증 키 한 곳이 발주 회사 지문을 넣는다(G-013).
    pub async fn set_debtor_key(&mut self, who: &Keypair, n: u8, debtor_key: [u8; 32]) -> TxResult {
        let i = ix(
            hangjeok::accounts::VerifyDocument { attestor: who.pubkey(), config: config_pda(), note: note_pda(&fp(n)) },
            hangjeok::instruction::SetDebtorKey { debtor_key },
        );
        self.send(&[i], &[who]).await
    }

    /// 검증 키 한 곳이 은행 입금일을 적어 입금 확인에 서명한다(G-008). 배를 넘기면 그 배 계정을 끝에 붙인다.
    pub async fn attest_paid_on(&mut self, who: usize, n: u8, paid_on: i64, remit_ref: [u8; 32], vessel: Option<u32>) -> TxResult {
        let a = self.att[who].insecure_clone();
        let f = fp(n);
        let nt = self.note_fp(f).await;
        let mut i = ix(
            hangjeok::accounts::AttestPaid {
                attestor: a.pubkey(),
                config: config_pda(),
                note: note_pda(&f),
                pair: pair_pda(&nt.supplier, &nt.group_key),
            },
            hangjeok::instruction::AttestPaidOn { paid_on, remit_ref },
        );
        if let Some(imo) = vessel {
            i.accounts.push(AccountMeta::new(vessel_pda(imo), false));
        }
        self.send(&[i], &[&a]).await
    }

    /// 업체가 감액 종결에 동의한다(G-018).
    pub async fn consent_settle_short(&mut self, who: &Keypair, n: u8, min_repaid: u64) -> TxResult {
        let i = ix(
            hangjeok::accounts::ConsentSettleShort { supplier: who.pubkey(), config: config_pda(), note: note_pda(&fp(n)) },
            hangjeok::instruction::ConsentSettleShort { min_repaid },
        );
        self.send(&[i], &[who]).await
    }
}

// ───────────── 7회차 P2 심사 칸 ─────────────

impl Env {
    /// 업체가 질문별 서류 해시를 붙인다(G-003). q 0은 양도 통지서.
    pub async fn attach_question_doc(&mut self, who: &Keypair, n: u8, q: u8, hash: [u8; 32]) -> TxResult {
        let i = ix(
            hangjeok::accounts::ConsentSettleShort { supplier: who.pubkey(), config: config_pda(), note: note_pda(&fp(n)) },
            hangjeok::instruction::AttachQuestionDoc { q, hash },
        );
        self.send(&[i], &[who]).await
    }

    /// 검증 키 자리 `who`가 질문 하나에 대조 서명한다(G-003).
    pub async fn attest_question(&mut self, who: usize, n: u8, q: u8) -> TxResult {
        let a = self.att[who].insecure_clone();
        let i = ix(
            hangjeok::accounts::VerifyDocument { attestor: a.pubkey(), config: config_pda(), note: note_pda(&fp(n)) },
            hangjeok::instruction::AttestQuestion { q },
        );
        self.send(&[i], &[&a]).await
    }

    /// 검증 키 자리 `who`가 매입 승인에 서명한다(G-004).
    pub async fn approve_purchase(&mut self, who: usize, n: u8, valid_secs: u32) -> TxResult {
        let a = self.att[who].insecure_clone();
        let i = ix(
            hangjeok::accounts::VerifyDocument { attestor: a.pubkey(), config: config_pda(), note: note_pda(&fp(n)) },
            hangjeok::instruction::ApprovePurchase { valid_secs },
        );
        self.send(&[i], &[&a]).await
    }

    async fn note_by_key(&mut self, who: &Keypair, n: u8, data: impl InstructionData) -> TxResult {
        let i = ix(hangjeok::accounts::NoteByKey { authority: who.pubkey(), config: config_pda(), note: note_pda(&fp(n)) }, data);
        self.send(&[i], &[who]).await
    }

    pub async fn revoke_approval(&mut self, who: &Keypair, n: u8) -> TxResult {
        self.note_by_key(who, n, hangjeok::instruction::RevokePurchaseApproval {}).await
    }

    pub async fn mark_no_finance(&mut self, who: &Keypair, n: u8) -> TxResult {
        self.note_by_key(who, n, hangjeok::instruction::MarkNoFinance {}).await
    }

    pub async fn set_hold(&mut self, who: &Keypair, n: u8, kind: u8) -> TxResult {
        self.note_by_key(who, n, hangjeok::instruction::SetHold { kind }).await
    }

    pub async fn clear_hold(&mut self, who: &Keypair, n: u8, new_due_ts: Option<i64>) -> TxResult {
        self.note_by_key(who, n, hangjeok::instruction::ClearHold { new_due_ts }).await
    }
}

// ───────────── 7회차 P3 돈의 길 ─────────────

impl Env {
    /// 선지급. 준비금 금고를 쓰기 가능으로 넘긴다(업체 부채 상계의 후순위 몫이 그리로 간다, G-017).
    pub async fn advance_rw(&mut self, sup: &Keypair, sup_token: &Pubkey, n: u8, imo: u32) -> TxResult {
        let g = self.debtor_group_fp(fp(n), imo).await;
        let mut i = ix2(
            hangjeok::accounts::Advance {
                supplier: sup.pubkey(),
                member: member_pda(&sup.pubkey()),
                config: config_pda(),
                vessel: vessel_pda(imo),
                note: note_pda(&fp(n)),
                supplier_reserve: sres_pda(&sup.pubkey()),
                group: group_pda(&g),
                pair: pair_pda(&sup.pubkey(), &g),
                mint: self.mint.pubkey(),
                vault: vault_pda(),
                reserve_vault: reserve_pda(),
                supplier_token: *sup_token,
                token_program: token_program(),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::Advance {},
        );
        for m in i.accounts.iter_mut() {
            if m.pubkey == reserve_pda() {
                m.is_writable = true;
            }
        }
        self.send(&[i], &[sup]).await
    }

    /// 되사기 대금(G-010): 업체와 `admin`이 함께 서명한다.
    pub async fn receive_buyback(&mut self, sup: &Keypair, sup_token: &Pubkey, admin: &Keypair, n: u8, amount: u64) -> TxResult {
        let i = ix2(
            hangjeok::accounts::ReceiveBuyback {
                supplier: sup.pubkey(),
                admin: admin.pubkey(),
                config: config_pda(),
                note: note_pda(&fp(n)),
                supplier_reserve: sres_pda(&sup.pubkey()),
                mint: self.mint.pubkey(),
                supplier_token: *sup_token,
                vault: vault_pda(),
                reserve_vault: reserve_pda(),
                token_program: token_program(),
            },
            hangjeok::instruction::ReceiveBuyback { amount, ref_hash: [8; 32] },
        );
        self.send(&[i], &[sup, admin]).await
    }

    /// 업체 부채로 옮기기(G-017).
    pub async fn book_supplier_debt(&mut self, who: &Keypair, n: u8) -> TxResult {
        let nt = self.note(n).await;
        let i = ix(
            hangjeok::accounts::BookSupplierDebt {
                admin: who.pubkey(),
                config: config_pda(),
                note: note_pda(&fp(n)),
                supplier_reserve: sres_pda(&nt.supplier),
            },
            hangjeok::instruction::BookSupplierDebt {},
        );
        self.send(&[i], &[who]).await
    }

    /// 수수료 금고 인출(G-040).
    pub async fn withdraw_fees(&mut self, who: &Keypair, to: &Pubkey, amount: u64) -> TxResult {
        let i = ix(
            hangjeok::accounts::WithdrawFees {
                admin: who.pubkey(),
                config: config_pda(),
                mint: self.mint.pubkey(),
                fee_vault: fee_pda(),
                recipient_token: *to,
                token_program: token_program(),
            },
            hangjeok::instruction::WithdrawFees { amount },
        );
        self.send(&[i], &[who]).await
    }

    /// 상각 뒤 회수(G-042). 입금일은 지금.
    pub async fn recover_written_off(&mut self, payer: &Keypair, payer_token: &Pubkey, sup_token: &Pubkey, n: u8, amount: u64) -> TxResult {
        let nt = self.note(n).await;
        let paid_on = self.now;
        let i = ix2(
            hangjeok::accounts::RecoverWrittenOff {
                payer: payer.pubkey(),
                config: config_pda(),
                note: note_pda(&fp(n)),
                supplier_reserve: sres_pda(&nt.supplier),
                group: group_pda(&nt.group_key),
                mint: self.mint.pubkey(),
                payer_token: *payer_token,
                vault: vault_pda(),
                reserve_vault: reserve_pda(),
                supplier_token: *sup_token,
                token_program: token_program(),
            },
            hangjeok::instruction::RecoverWrittenOff { amount, paid_on, remit_ref: [6; 32] },
        );
        self.send(&[i], &[payer]).await
    }

    // ───────────── 7회차 P4 ─────────────

    /// 쌍별 약정 한도(G-019)
    pub async fn set_pair_limit(&mut self, who: &Keypair, supplier: &Pubkey, g: [u8; 32], limit: u64) -> TxResult {
        let i = ix2(
            hangjeok::accounts::SetPairLimit {
                admin: who.pubkey(),
                config: config_pda(),
                pair: pair_pda(supplier, &g),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::SetPairLimit { supplier: *supplier, group_key: g, limit },
        );
        self.send(&[i], &[who]).await
    }

    /// 닫는 명령(감액 종결 0, 상각 1, 이의 인용 2)에 쌍 계정을 `remaining_accounts` 첫 자리로 붙여 보낸다(G-019)
    pub async fn close_with_pair(&mut self, kind: u8, n: u8, imo: u32, sup_token: &Pubkey) -> TxResult {
        let admin = self.admin.insecure_clone();
        let nt = self.note_of(n).await;
        let acc = self.close_accounts(&admin.pubkey(), n, imo, sup_token, kind == 2).await;
        let mut i = match kind {
            0 => ix2(acc, hangjeok::instruction::SettleShort {}),
            1 => ix2(acc, hangjeok::instruction::WriteOff {}),
            _ => ix2(acc, hangjeok::instruction::ResolveDispute { upheld: true }),
        };
        i.accounts.push(AccountMeta::new(pair_pda(&nt.supplier, &nt.group_key), false));
        self.send(&[i], &[&admin]).await
    }

    /// 새 매입 멈춤 사유 검사(G-021). 누구나
    pub async fn check_stop(&mut self, who: &Keypair) -> TxResult {
        let i = ix2(
            hangjeok::accounts::CheckStop { caller: who.pubkey(), config: config_pda() },
            hangjeok::instruction::CheckStop {},
        );
        self.send(&[i], &[who]).await
    }

    /// 새 매입 멈춤 풀기(G-021). 관리자
    pub async fn clear_stop(&mut self, who: &Keypair) -> TxResult {
        let i = ix2(
            hangjeok::accounts::AdminOnly { admin: who.pubkey(), config: config_pda() },
            hangjeok::instruction::ClearStop { evidence_hash: [9u8; 32] },
        );
        self.send(&[i], &[who]).await
    }

    /// 지금 칸 번호의 통계(G-021). 칸이 지났으면 빈 칸
    pub async fn month_now(&mut self) -> MonthStat {
        let m = (self.now / MONTH_SECS) as u32;
        let c = self.config().await;
        let st = c.months[(m % 4) as usize];
        if st.month == m { st } else { MonthStat::default() }
    }

    /// 대형 채무자 표시(G-020). 관리자
    pub async fn set_group_large(&mut self, who: &Keypair, g: [u8; 32], large: bool, rating_hash: [u8; 32]) -> TxResult {
        let i = ix2(
            hangjeok::accounts::SetGroupLarge {
                admin: who.pubkey(),
                config: config_pda(),
                group: group_pda(&g),
                system_program: anchor_lang::system_program::ID,
            },
            hangjeok::instruction::SetGroupLarge { group_key: g, large, rating_hash },
        );
        self.send(&[i], &[who]).await
    }

    /// 상위 캐시 다시 세기(G-020). 누구나. 그룹 계정을 `remaining_accounts`로 붙인다
    pub async fn recompute_top(&mut self, who: &Keypair, groups: &[[u8; 32]]) -> TxResult {
        let mut i = ix2(
            hangjeok::accounts::CheckStop { caller: who.pubkey(), config: config_pda() },
            hangjeok::instruction::RecomputeTop {},
        );
        for g in groups {
            i.accounts.push(AccountMeta::new_readonly(group_pda(g), false));
        }
        self.send(&[i], &[who]).await
    }
}
