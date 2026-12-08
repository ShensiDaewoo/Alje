# 선장 패스키 인수 확인: 프로그램 쪽 명세 (G-033, 2026-12-08)

상태: **앱·서버 쪽은 구현, 프로그램 쪽은 설계.** 지금은 서버가 WebAuthn 확인 응답을 검증한다(체인 밖 검증, `app/server/src/passkey.ts`). 이 문서는 프로그램 작업 흐름이 `programs/hangjeok`에 같은 검사를 넣을 때 쓸 명세다. 이 작업 흐름은 `programs/`를 고치지 않았다.

시험한 것과 하지 않은 것:
- 시험함: 브라우저 가상 인증기(Playwright CDP `WebAuthn.addVirtualAuthenticator`, 내부 인증기·사용자 확인 켬)로 등록·서명(`app/e2e/tests/52-captain-passkey.test.mjs`), 시험 안의 소프트웨어 인증기(Node P-256 키, attestation `none`)로 서버 검증·거절(`app/server/test/signing.test.ts`), 서버가 만든 사전 컴파일 명령을 로컬 검증기에 그대로 보내기.
- 시험하지 않음: 실제 휴대전화, 실제 선장, 동기화되는 패스키(iCloud·Google 비밀번호 관리자), 다른 기기 QR(hybrid) 흐름, 개발망.

## 1. 서명되는 내용과 도전값

WebAuthn 인증기는 `authenticatorData ‖ sha256(clientDataJSON)`에 P-256(ES256)으로 서명한다. 앱은 도전값(challenge)을 아래처럼 만든다(`app/lib/src/secp256r1.ts`의 `receiptChallenge`).

```
receipt_hash = sha256(영수 내용 JSON(열쇠 이름 순서, UTF-8))      // 32바이트. 서버가 만들고 저장한다
challenge    = sha256(receipt_hash ‖ port_call 계정 주소(32) ‖ note.fingerprint(32))   // 32바이트
clientDataJSON.challenge = base64url(challenge)                     // 채움 없이 43자
```

영수 내용에는 채권 지문, 기항 주소, 송장번호·줄·액면, 체인의 인수증 해시(있으면), 선장이 적은 물품 글, 한 번 쓰는 `nonce`가 들어간다. 프로그램은 JSON을 다시 만들지 않는다. `receipt_hash`를 인자로 받아 위 식으로 도전값을 다시 만들고 `clientDataJSON`과 맞춘다. 그래서 같은 확인 응답을 다른 채권·다른 기항·다른 영수 내용에 쓸 수 없다.

## 2. 사전 컴파일 명령(이미 구현, `app/lib/src/secp256r1.ts`)

프로그램 ID `Secp256r1SigVerify1111111111111111111111111`. 데이터 배치(`new_secp256r1_instruction`과 같다):

| 바이트 | 내용 |
|---|---|
| 0 | 서명 수 = 1 |
| 1 | 채움 = 0 |
| 2..16 | `Secp256r1SignatureOffsets` u16 LE 일곱 칸: `signature_offset`=49, `signature_instruction_index`=0xFFFF, `public_key_offset`=16, `public_key_instruction_index`=0xFFFF, `message_data_offset`=113, `message_data_size`=내용 길이, `message_instruction_index`=0xFFFF |
| 16..49 | 압축 공개 키(0x02/0x03 ‖ x) |
| 49..113 | 서명 r ‖ s. s 는 낮은 S(s ≤ n/2)로 바꾼다. 인증기는 DER 을 주므로 `derToRaw` → `normalizeLowS` |
| 113.. | 내용 = authenticatorData ‖ sha256(clientDataJSON) |

번호 칸 0xFFFF 는 "이 명령 안의 자료"다. 프로그램은 0xFFFF 가 아닌 명령을 받지 않는다(다른 명령의 자료를 가리키게 하면 프로그램이 읽어야 할 곳이 달라진다).

## 3. 계정 칸(끝에 덧붙임)

`PortCall` 끝:
```rust
pub master_p256: [u8; 33],          // 등록한 선장 패스키(압축 P-256). 0이면 미등록
pub master_p256_votes: u8,          // 같은 키에 서명한 검증자 비트맵
pub pending_master_p256: [u8; 33],  // 확정 뒤 들어온 다른 키(선장 키와 같은 교체 규칙)
pub pending_master_p256_votes: u8,
```
`Note` 끝:
```rust
pub passkey_receipt_hash: [u8; 32],   // 0이면 패스키 인수 확인 없음. 한 번만 쓴다
pub passkey_p256_hash: [u8; 32],      // sha256(쓴 압축 공개 키 33바이트). 서버 기록의 "패스키 공개 키 해시"와 같은 식
pub passkey_assertion_hash: [u8; 32], // sha256(authenticatorData ‖ clientDataJSON ‖ 서명 r‖s(낮은 S)) — 아래 주의
pub passkey_ts: i64,                  // 확인한 체인 시각
```
주의: 서버 기록의 확인 응답 해시는 DER 서명으로 셈한다(`sha256(authenticatorData ‖ clientDataJSON ‖ DER 서명)`). 프로그램은 DER 을 보지 못하므로 r‖s(낮은 S)로 센다. 두 값은 다르다. 앱은 프로그램이 생기면 프로그램 식의 값도 함께 보인다.

계정이 커진다. `INIT_SPACE`로 새로 만드는 계정은 새 크기다. 이미 있는 계정을 새 배치로 읽으면 Anchor 가 풀지 못하므로, 새 원장에서 시작하거나 `enroll_master_passkey`가 `realloc`으로 늘린다. `app/lib/src/accounts.ts`의 해독기는 끝 칸이 없으면 0으로 읽게 고친다.

## 4. 명령

### `enroll_master_passkey(p256: [u8; 33])`

계정: `enroll_master_key`와 같다(`AttestDeparture`: `attestor`(서명), `config`, `port_call`(쓰기)).

검사(앞에서부터):
1. `attestor_bit(cfg, attestor)` — 검증 자리가 아니면 `NotAttestor`.
2. `port_confirmed(port_call.arrival_votes)` 아니면 `PortCallUnattested`.
3. 출항이 확정됐으면 `VesselDeparted`.
4. `p256[0]`이 2나 3이 아니면 `BadMasterKey`. (곡선 위의 점인지는 사전 컴파일이 서명 때 본다)
5. 표 모으기와 교체는 `enroll_master_key`와 같은 규칙(확정된 키는 다른 키가 정족수에 닿을 때까지 그대로).

### `countersign_passkey(receipt_hash: [u8; 32], authenticator_data: Vec<u8>, client_data_json: Vec<u8>)`

같은 거래 안에서 **바로 앞 명령**이 secp256r1 사전 컴파일이어야 한다. 거래 = `[사전 컴파일, countersign_passkey]`.

계정:

| 이름 | 종류 | 뜻 |
|---|---|---|
| `payer` | `Signer` | 수수료를 내는 아무 키(업체·서버). 권한은 패스키 서명이 준다 |
| `config` | `Account<Config>` 시드 `config` | 정족수·최대 정박 |
| `port_call` | `Account<PortCall>` 시드 `call ‖ vkey ‖ arrival` | 등록한 패스키 |
| `note` | `Account<Note>` 쓰기, 시드 `note ‖ fingerprint` | 기록할 채권 |
| `instructions` | `UncheckedAccount`, `address = sysvar::instructions::ID` | 명령 sysvar |

검사(앞에서부터):
1. `note.status == ST_REGISTERED` 아니면 `BadStatus`. `note.port_call == port_call.key()` 아니면 `AccountMismatch`.
2. `port_call.master_p256`이 0이 아니고 `enough(master_p256_votes)` 아니면 `PasskeyNotEnrolled`.
3. 출항 확정이거나 `now > arrival + max_stay`면 `VesselDeparted`(`countersign_note`와 같다).
4. `note.passkey_receipt_hash != [0; 32]`이면 `PasskeyAlreadyConfirmed`.
5. 명령 sysvar 살피기:
   ```rust
   let ixs = &ctx.accounts.instructions;
   let cur = load_current_index_checked(ixs)? as usize;
   require!(cur > 0, HjError::PasskeyMismatch);
   let pre = load_instruction_at_checked(cur - 1, ixs)?;
   require!(pre.program_id == SECP256R1_ID, HjError::PasskeyMismatch);
   let d = &pre.data;
   require!(d.len() >= 16 && d[0] == 1, HjError::PasskeyMismatch);           // 서명 하나
   let u = |k: usize| u16::from_le_bytes([d[2 + 2 * k], d[3 + 2 * k]]) as usize;
   let (sig_off, sig_ix, pk_off, pk_ix, msg_off, msg_len, msg_ix) = (u(0), u(1), u(2), u(3), u(4), u(5), u(6));
   require!(sig_ix == 0xFFFF && pk_ix == 0xFFFF && msg_ix == 0xFFFF, HjError::PasskeyMismatch);
   require!(pk_off + 33 <= d.len() && sig_off + 64 <= d.len() && msg_off + msg_len <= d.len(), HjError::PasskeyMismatch);
   require!(d[pk_off..pk_off + 33] == port_call.master_p256, HjError::PasskeyMismatch);
   let mut want = authenticator_data.clone();
   want.extend_from_slice(&hashv(&[&client_data_json]).to_bytes());
   require!(d[msg_off..msg_off + msg_len] == want[..], HjError::PasskeyMismatch);
   ```
   서명 자체는 검증기가 사전 컴파일로 검증한다. 서명이 틀리면 거래 전체가 실패하고 이 명령까지 오지 않는다. 프로그램이 볼 것은 "그 사전 컴파일이 이 공개 키와 이 내용으로 돌았는가"뿐이다. 바로 앞 명령만 보므로 사전 컴파일 하나를 두 명령이 나눠 쓰지 못한다.
6. `authenticator_data.len() >= 37`, 플래그 바이트(`authenticator_data[32]`)의 UP(0x01)가 서 있어야 한다. 아니면 `PasskeyMismatch`. RP ID 해시(앞 32바이트)는 설정에 칸이 없으면 보지 않는다(선택: `ConfigExt`에 `passkey_rp_id_hash: [u8; 32]`를 두고 0이 아니면 맞춘다). 서버는 RP ID 를 본다.
7. `client_data_json`: WebAuthn 2판 5.8.1절(clientDataJSON 직렬화와 제한 검증 알고리즘)의 방식. 바이트가 정확히 `{"type":"webauthn.get","challenge":"` 로 시작하고, 그 뒤 43바이트가 `base64url(sha256(receipt_hash ‖ port_call.key() ‖ note.fingerprint))`, 그다음 바이트가 `"`이어야 한다. 아니면 `PasskeyChallengeMismatch`. 브라우저는 이 순서로 만든다. JSON 전체를 풀 필요가 없다.
8. 기록: `passkey_receipt_hash = receipt_hash`, `passkey_p256_hash = sha256(master_p256)`, `passkey_assertion_hash = sha256(authenticator_data ‖ client_data_json ‖ d[sig_off..sig_off + 64])`, `passkey_ts = now`, `evidence = EVIDENCE_MASTER`(`countersign_note`와 같다. 관문 2 설정은 선지급 때 `evidence.min(EVIDENCE_DOC)`로 깎으므로 선지급률을 올리지 않는다).
9. 이벤트 `NotePasskeyReceipt { fingerprint, receipt_hash, p256_hash, assertion_hash }`.

## 5. 새 오류(기존 오류 끝에 덧붙임, `errors.rs` 방식의 한국어)

| 이름 | 문장(제안) |
|---|---|
| `PasskeyNotEnrolled` | 이 기항에 정족수가 등록한 선장 패스키가 없습니다 |
| `PasskeyMismatch` | 바로 앞 명령이 이 기항의 선장 패스키로 이 내용에 서명한 secp256r1 검증이 아닙니다 |
| `PasskeyChallengeMismatch` | 패스키가 서명한 도전값이 이 채권·기항·영수 내용과 맞지 않습니다 |
| `PasskeyAlreadyConfirmed` | 이 채권은 이미 선장 패스키로 인수 확인했습니다 |

보충 기획서 3.5절은 `PasskeyMismatch` 하나만 두었다. 위처럼 나누면 화면이 까닭을 더 정확히 보인다. 하나로 합쳐도 앱은 맞춘다.

## 6. 프로그램 쪽 시험(제안)

네이티브 시험 틀(`solana-program-test`)에는 secp256r1 사전 컴파일이 없을 수 있다. 그때는 바이트코드 시험이나 로컬 검증기 시험으로 돈다(아래 7절에서 로컬 검증기는 된다).

- 정족수 등록 → 확인 성공(`evidence`, 해시 칸, 이벤트).
- 등록 전 → `PasskeyNotEnrolled`. 한 자리만 등록 → `PasskeyNotEnrolled`.
- 다른 P-256 키로 서명한 사전 컴파일 → `PasskeyMismatch`.
- 사전 컴파일이 없거나 바로 앞이 아님(사이에 다른 명령) → `PasskeyMismatch`.
- 번호 칸이 0xFFFF 가 아님(다른 명령의 자료를 가리킴) → `PasskeyMismatch`.
- `client_data_json`을 바꿈(내용 해시가 달라짐) → `PasskeyMismatch`. 도전값이 다른 채권·다른 기항·다른 `receipt_hash` → `PasskeyChallengeMismatch`.
- 높은 S → 사전 컴파일이 거래를 거절(프로그램까지 오지 않음).
- 출항 확정 뒤 → `VesselDeparted`. 두 번 → `PasskeyAlreadyConfirmed`.
- 관문 2 설정에서 선지급률이 서류 대조와 같음.

## 7. 로컬 검증기의 secp256r1 사전 컴파일

`npx tsx app/lib/scripts/probe-secp256r1.ts http://127.0.0.1:<RPC 포트>`(로컬 주소만 받는다)로 봤다. 2026-12-08, `solana-test-validator 4.1.2`(feature-set 3345198602), 새 원장:

- 맞는 서명의 사전 컴파일 명령 하나만 든 거래: **들어감**.
- 내용 한 바이트를 바꾼 서명: 시뮬레이션에서 거절, `custom program error: 0x2`(사전 컴파일 오류 `InvalidSignature`).
- 같은 서명의 높은 S 표현(n − s): 거절, `0x2`. 낮은 S 로 바꿔 보내야 한다.

`app/server/test/signing.test.ts`도 서버가 검증한 확인 응답으로 만든 명령을 시험 검증기에 보내 들어가는 것과, 내용을 바꾸면 거절되는 것을 본다. 개발망에서는 보내지 않았다.

## 8. 앱이 바꿀 것(프로그램이 생기면)

- `app/lib`: `ix.countersignPasskey`, `ix.enrollMasterPasskey`, 해독기의 새 칸, 오류 표 재생성(`npm run gen`).
- `app/server/src/passkey.ts`: 인수 확인 뒤 `[secp256r1FromAssertion(...).instruction, countersign_passkey]` 거래를 보낸다(수수료는 서버 키). 등록은 운영자·심사 담당 두 자리가 `enroll_master_passkey`에 서명한다.
- 화면(`#/receipt/:fp`): "체인 밖 검증(서버)" 표시를 "프로그램이 검증"으로 바꾼다.
