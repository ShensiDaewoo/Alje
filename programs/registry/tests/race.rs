//! 공용 등록부 경합 시험: 두 매입 금융회사가 같은 송장을 거의 같이 잡으면 하나만 된다.
//! 회원 금융회사 목록에 없는 키는 잡지 못한다(6회차 G8).
//! 프로그램을 네이티브로 실행한다(알제 시험과 같은 방식, solana-sysvar 3.x → 5.x 시스템 호출 다리).
use anchor_lang::prelude::{AccountInfo, ProgramError, Pubkey};
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use registry::{Claim, SEED_CLAIM, SEED_CONFIG};
use solana_keypair::Keypair;
use solana_program_test::*;
use solana_signer::Signer;
use solana_transaction::Transaction;

struct Bridge;

impl solana_sysvar_v3::program_stubs::SyscallStubs for Bridge {
    fn sol_log(&self, message: &str) {
        solana_sysvar_v5::program_stubs::sol_log(message)
    }
    fn sol_log_data(&self, fields: &[&[u8]]) {
        solana_sysvar_v5::program_stubs::sol_log_data(fields)
    }
    fn sol_invoke_signed(&self, ix: &Instruction, infos: &[AccountInfo], seeds: &[&[&[u8]]]) -> Result<(), ProgramError> {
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
        solana_sysvar_v5::program_stubs::sol_invoke_signed(&ix4, infos, seeds)
    }
    fn sol_get_rent_sysvar(&self, var_addr: *mut u8) -> u64 {
        unsafe { *(var_addr as *mut solana_rent_v3::Rent) = solana_rent_v3::Rent::default() };
        0
    }
    fn sol_get_clock_sysvar(&self, var_addr: *mut u8) -> u64 {
        solana_program_test::sol_get_clock_sysvar(var_addr)
    }
    fn sol_get_stack_height(&self) -> u64 {
        solana_sysvar_v5::program_stubs::sol_get_stack_height()
    }
    fn sol_set_return_data(&self, data: &[u8]) {
        solana_sysvar_v5::program_stubs::sol_set_return_data(data)
    }
}

fn entry(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> Result<(), ProgramError> {
    let pid: &'static Pubkey = Box::leak(Box::new(*program_id));
    let data: &'static [u8] = Box::leak(data.to_vec().into_boxed_slice());
    let accounts = unsafe { std::mem::transmute::<&[AccountInfo<'_>], &'static [AccountInfo<'static>]>(accounts) };
    registry::entry(pid, accounts, data)
}

fn claim_pda(fp: &[u8; 32]) -> Pubkey {
    Pubkey::find_program_address(&[SEED_CLAIM, fp], &registry::ID).0
}

fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[SEED_CONFIG], &registry::ID).0
}

fn set_financiers_ix(admin: &Pubkey, financiers: Vec<Pubkey>) -> Instruction {
    let accounts = registry::accounts::SetFinanciers { admin: *admin, config: config_pda(), system_program: anchor_lang::system_program::ID };
    Instruction { program_id: registry::ID, accounts: accounts.to_account_metas(None), data: registry::instruction::SetFinanciers { financiers }.data() }
}

fn claim_ix(who: &Pubkey, fp: [u8; 32]) -> Instruction {
    let accounts = registry::accounts::ClaimInvoice {
        financier: *who,
        config: config_pda(),
        claim: claim_pda(&fp),
        system_program: anchor_lang::system_program::ID,
    };
    Instruction { program_id: registry::ID, accounts: accounts.to_account_metas(None), data: registry::instruction::Claim { fingerprint: fp }.data() }
}

fn release_ix(who: &Pubkey, fp: [u8; 32]) -> Instruction {
    let accounts = registry::accounts::ReleaseInvoice { financier: *who, claim: claim_pda(&fp) };
    Instruction { program_id: registry::ID, accounts: accounts.to_account_metas(None), data: registry::instruction::Release { fingerprint: fp }.data() }
}

fn err_code(r: &Result<(), BanksClientError>) -> Option<u32> {
    let s = format!("{:?}", r.as_ref().err()?);
    let i = s.find("Custom(")? + 7;
    s[i..].split(')').next()?.parse().ok()
}

#[tokio::test]
async fn only_the_first_financier_claims_an_invoice() {
    let mut pt = ProgramTest::new("registry", registry::ID, processor!(entry));
    pt.prefer_bpf(false);
    let ctx = pt.start_with_context().await;
    solana_sysvar_v3::program_stubs::set_syscall_stubs(Box::new(Bridge));
    let (fin_a, fin_b, stranger, admin) = (Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new());
    let payer = ctx.payer.insecure_clone();
    let fp = [42u8; 32];
    // 두 금융회사와 외부 키, 등록부 관리자 지갑에 수수료와 계정 임대료를 넣는다
    let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let fund = [&fin_a, &fin_b, &stranger, &admin].map(|k| {
        anchor_lang::solana_program::system_instruction::transfer(&payer.pubkey(), &k.pubkey(), 1_000_000_000)
    });
    ctx.banks_client.process_transaction(Transaction::new_signed_with_payer(&fund, Some(&payer.pubkey()), &[&payer], bh)).await.unwrap();
    let send = |ixs: Vec<Instruction>, who: &Keypair, bh| {
        Transaction::new_signed_with_payer(&ixs, Some(&payer.pubkey()), &[&payer, who], bh)
    };

    // 등록부 설정이 없으면 아무도 잡지 못한다(설정 계정이 없다: Anchor 3012 AccountNotInitialized)
    let r = ctx.banks_client.process_transaction(send(vec![claim_ix(&fin_a.pubkey(), fp)], &fin_a, bh)).await;
    assert_eq!(err_code(&r), Some(3012));
    // 관리자가 회원 금융회사 두 곳을 정한다. 그 뒤 다른 키는 목록을 바꾸지 못한다(6002 = NotAdmin), 목록 길이는 8까지(6003)
    let r = ctx.banks_client.process_transaction(send(vec![set_financiers_ix(&admin.pubkey(), vec![fin_a.pubkey(), fin_b.pubkey()])], &admin, bh)).await;
    assert!(r.is_ok(), "{r:?}");
    let r = ctx.banks_client.process_transaction(send(vec![set_financiers_ix(&stranger.pubkey(), vec![stranger.pubkey()])], &stranger, bh)).await;
    assert_eq!(err_code(&r), Some(6002));
    let r = ctx.banks_client.process_transaction(send(vec![set_financiers_ix(&admin.pubkey(), vec![stranger.pubkey(); 9])], &admin, bh)).await;
    assert_eq!(err_code(&r), Some(6003));
    // 목록에 없는 키는 공개된 지문을 먼저 잡지 못한다(6001 = NotFinancier)
    let r = ctx.banks_client.process_transaction(send(vec![claim_ix(&stranger.pubkey(), fp)], &stranger, bh)).await;
    assert_eq!(err_code(&r), Some(6001));
    assert!(ctx.banks_client.get_account(claim_pda(&fp)).await.unwrap().is_none());

    // 두 금융회사가 같은 블록 해시로 거의 같이 잡는다(각자 수수료를 내고 서명). 하나만 된다
    let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let tx = |who: &Keypair| Transaction::new_signed_with_payer(&[claim_ix(&who.pubkey(), fp)], Some(&payer.pubkey()), &[&payer, who], bh);
    let (tx_a, tx_b) = (tx(&fin_a), tx(&fin_b));
    let (bc_a, bc_b) = (ctx.banks_client.clone(), ctx.banks_client.clone());
    let (ra, rb) = tokio::join!(bc_a.process_transaction(tx_a), bc_b.process_transaction(tx_b));
    assert_eq!([ra.is_ok(), rb.is_ok()].iter().filter(|ok| **ok).count(), 1, "하나만 잡아야 한다: {ra:?} / {rb:?}");
    let (winner, loser) = if ra.is_ok() { (&fin_a, &fin_b) } else { (&fin_b, &fin_a) };
    // 진 쪽은 "이미 있는 계정"(시스템 프로그램 오류 0)으로 실패한다
    assert_eq!(err_code(if ra.is_ok() { &rb } else { &ra }), Some(0));
    let acc = ctx.banks_client.get_account(claim_pda(&fp)).await.unwrap().unwrap();
    let c = Claim::try_deserialize(&mut acc.data.as_slice()).unwrap();
    assert_eq!(c.financier, winner.pubkey());

    // 잡지 않은 금융회사는 놓을 수 없다(오류 6000 = NotClaimant)
    let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let r = ctx
        .banks_client
        .process_transaction(Transaction::new_signed_with_payer(&[release_ix(&loser.pubkey(), fp)], Some(&payer.pubkey()), &[&payer, loser], bh))
        .await;
    assert_eq!(err_code(&r), Some(6000));
    // 잡은 쪽이 놓으면 계정이 닫히고, 그 뒤에는 다른 금융회사가 잡을 수 있다
    let r = ctx
        .banks_client
        .process_transaction(Transaction::new_signed_with_payer(&[release_ix(&winner.pubkey(), fp)], Some(&payer.pubkey()), &[&payer, winner], bh))
        .await;
    assert!(r.is_ok(), "{r:?}");
    assert!(ctx.banks_client.get_account(claim_pda(&fp)).await.unwrap().is_none());
    let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    // 놓이는 순간에도 목록 밖의 키는 다시 잡지 못한다
    let r = ctx.banks_client.process_transaction(send(vec![claim_ix(&stranger.pubkey(), fp)], &stranger, bh)).await;
    assert_eq!(err_code(&r), Some(6001));
    let r = ctx
        .banks_client
        .process_transaction(Transaction::new_signed_with_payer(&[claim_ix(&loser.pubkey(), fp)], Some(&payer.pubkey()), &[&payer, loser], bh))
        .await;
    assert!(r.is_ok(), "{r:?}");
    // 목록에서 빠진 금융회사도 이미 잡은 송장은 놓을 수 있고, 그 뒤 다시 잡지는 못한다
    let r = ctx.banks_client.process_transaction(send(vec![set_financiers_ix(&admin.pubkey(), vec![winner.pubkey()])], &admin, bh)).await;
    assert!(r.is_ok(), "{r:?}");
    let r = ctx.banks_client.process_transaction(send(vec![release_ix(&loser.pubkey(), fp)], loser, bh)).await;
    assert!(r.is_ok(), "{r:?}");
    let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let r = ctx.banks_client.process_transaction(send(vec![claim_ix(&loser.pubkey(), fp)], loser, bh)).await;
    assert_eq!(err_code(&r), Some(6001));
}
