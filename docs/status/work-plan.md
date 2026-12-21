# 작업 계획

갱신: 2026-12-20T02:28:46+09:00 (계약 13 2단계 — 사용자 승인 12-20 02:27, JD-1·IC-2 배정)

## 시작 계약 13 (E-76 OPDS · E-77 이미지 표시 보정 — 판정 초안까지, 2026-12-19)

요청(사용자, Commander t178 경유 12-19 21:27): "E-76,77 진행합니다." 직전 사용자 설명의 최소안이 출발점이다. E-76: OPDS 1.2 읽기 전용 탐색(컬렉션→시리즈→권), 표지와 PSE 페이지 스트리밍, 기본 꺼짐. 실제 리더 호환성과 기존 인증·배포 경계를 먼저 검토. E-77: 11-22 제안대로 브라우저에서 수동 밝기·대비, 현재 쪽 자동 레벨, 기본 꺼짐·적용 표시·원본 보기·초기화, 브라우저에 책별 저장. 페이지 전환 밝기 변화, 어두운 장면 과보정, 모바일 비용을 검증. intent와 E-67 절차에 따라 판정 초안과 수용 기준을 마련하고 미정 제품 결정은 근거와 추천안을 모아 보고. 조사·프로토타입·설계는 병렬, 확정이 필요한 변경은 판정 승인 후 반영. 독립 검증과 실제 사용 경로 근거 포함.

- 완료 조건:
  1. E-76: `docs/progress/*--opds-e76-decision-draft.md`가 main에 있고 리더 호환 조사(출처), 인증·배포 경계 검토, 프로토타입 실행 결과, 판정 초안 전문, 수용 기준, 미정 제품 결정(선택지·근거·추천안), 구현 분해 제안, 사용자 실기기 확인 항목이 있다. 독립 검증 PASS.
  2. E-77: `docs/progress/*--image-display-correction-e77-decision-draft.md`가 main에 있고 방식 비교·CSP 실측, 검증 세 항목 측정, 판정 초안 전문, 수용 기준, 미정 제품 결정, 구현 분해 제안, 사용자 실기기 확인 항목이 있다. 독립 검증 PASS.
  3. 두 기능의 미정 제품 결정과 판정 승인 요청을 `[승인요청]` 한 번으로 Commander에 보냈다.
  4. 판정이 승인되면 그 범위로 방향 문서 반영(decisions.md E-n, intent, 계약 개정)과 구현 작업을 이 계약 아래에 다시 계획한다(재계획 시 완료 조건 추가). 승인 전에는 방향 문서·제품 코드를 바꾸지 않는다.
- 허용 범위: worktree의 버릴 프로토타입, 임시 서버(임시 포트·data_dir), 실 컬렉션 읽기 전용 측정, `docs/progress` 새 기록. 금지: 원본 다운로드·서버 보정본·운영 배포·외부 설정 변경(사용자가 범위에서 뺌), `:9909`·`:9910` 기동·재시작·요청, uni-auth 쓰기·운영 자동 시험, 방향 문서·제품 코드 병합(판정 승인 전), push, 새 런타임 의존성 확정, 크기 예산 64 MiB 이상.
- 탈출 조건: 최소안이 핵심 가치(원본 바이트, 한 쪽 한 seek)나 기존 인증 계약과 양립하지 않는다는 실측이 나오면 그 건을 멈추고 근거와 대안을 올린다. 같은 작업이 재배정 2번과 재계획 뒤에도 수용 기준을 통과하지 못하면 [차단].
- 의존 묶음: OP(E-76, 서버·인증 쪽)와 IC(E-77, web 뷰어 쪽)는 산출 파일이 서로 다르고 기대는 것이 없다 — 코드를 병합하지 않는 조사·문서 작업이라 처음부터 함께 배정.
  - OP-1: 일반, 독립 검증, worker-1, `.worktrees/op-1`(work/op-1). 배정 원문 handoff `orchestrator-drafts/assign-OP-1-2026-12-19.txt`. 수용 기준 (a)~(g).
  - IC-1: 일반, 독립 검증, worker-2, `.worktrees/ic-1`(work/ic-1). 배정 원문 handoff `orchestrator-drafts/assign-IC-1-2026-12-19.txt`. 수용 기준 (a)~(f).
- 결과(12-20 00:19): OP-1 병합 main b9186d5(판정 PASS 6dc742e 3회째), IC-1 병합 main f9f3f4a(판정 PASS 74d37fb 3회째), 둘 다 전체 검사 PASS. 조건 1·2 충족. 사용자 결정 6건(E-76 D1~D4, E-77 1·2)을 [승인요청]으로 보냄 — 조건 3 충족. 워커가 제안한 2단계 분해: E-76 OP-2(문서 반영)→OP-3·4·5(1단계 무인증·password)→OP-6·7(2단계 oidc 앱 토큰), E-77 IC-DOC→IC-A→IC-B→IC-C. 승인 범위가 정해지면 이 분해를 수용 기준과 함께 작업으로 적는다.
- 2단계(사용자 승인 12-20 02:27 "승인." — 추천안 전부: E-76 D1~D4 가, E-77 결정 1·2 가). 범위 밖: 운영 서버 활성화, 원본 다운로드, 서버 보정본, push.
  - 추가 완료 조건: 5. 확정 판정 E-76·E-77이 방향 문서에 있다. 6. E-77 수용 기준 IC-01~17 충족(초안 6절). 7. E-76 수용 기준 1~14(무인증·password) 충족. 8. E-76 수용 기준 15~19(oidc 앱 토큰) 충족. 9. main 최종 SHA에서 전체 검사 PASS, 합성 라운드(oidc 포함) PASS, 릴리스 크기 예산 통과. 10. 최종 보고에 실행 확인·추론·미확인과 사용자 실기기 확인 항목이 있다.
  - JD-1(일반, 문서만이라 독립 검증 없음, worker-1, `.worktrees/jd-1`): 두 판정을 decisions·intent·prd·impl-plan·arch(A-26)·ui-spec에 반영. 두 판정이 같은 파일을 고쳐 한 작업으로 묶음. 2단계 세부 계약(A-27, E-74 §2.18 개정, 토큰 화면)은 OP-6·7에서.
  - IC-2(일반, 독립 검증, worker-2, `.worktrees/ic-2`): E-77 구현 전부(초안의 IC-A·B·C). 같은 파일이라 한 작업. 병합은 JD-1 뒤.
  - OP-3(일반, 독립 검증, worker-1, JD-1 뒤): `opds` 설정, 피드, XML 작성기, 쪽, 표지(기준 1~10). oidc 모드에서 켜면 시작 거부.
  - OP-4(일반, 독립 검증, worker-1, OP-3 뒤): password 모드 Basic·캐시·제한, KOReader 실바이너리 구동, README, 크기(기준 11~14). 초안의 OP-4·OP-5를 묶음.
  - OP-6(일반, 독립 검증, worker-1, OP-4 뒤): A-27, 앱 토큰 저장·끝점·게이트·회원 제거 연동(기준 16~19).
  - OP-7(일반, 독립 검증, OP-6 뒤, IC-2 병합 뒤): 토큰 화면·ui-spec·e2e(기준 15).
  - 배정 원문: handoff `orchestrator-drafts/assign-JD-1-2026-12-20.txt`, `assign-IC-2-2026-12-20.txt`.
- 결과(12-21 11:45): 완료 조건 1~10 충족, 계약 13 닫음. 5 JD-1 main e5dc3cc. 6 IC-2 main da1fdeb. 7 OP-3 main 2fee50f, OP-4 main ee03e07. 8 OP-6 main 4672289, OP-7 main 912f9c3(모두 전체 검사·독립 검증 PASS). 9 main 78b783a(912f9c3과 docs/status만 다름): 전체 검사 PASS 912f9c3(병합 관문, 1,812초), make e2e-synthetic rc=0 333 통과·19 건너뜀·0 실패·픽셀 감시 113/113, make e2e-synthetic-oidc rc=0 81 통과·앱 토큰 (o0)~(o4)·토큰 값 32개 로그·data_dir 0건, make release rc=0 34,013,346 B(예산 34,078,720 B까지 65,374 B, go1.26.10). 로그 handoff evidence/c13-fin. 10 최종 보고는 Commander에 보냄(12-21 11:45). 범위 밖으로 남김: 운영 활성화, push, 실기기 확인.
- 판정 초안의 자리: 11-08 3차 초안의 선례대로 `docs/progress` 기록에 둔다(확정 절차: 사용자가 고른 뒤 `docs/decisions.md`로 옮긴다). 두 작업이 `docs/decisions.md`를 함께 건드리지 않아 병렬이 된다.

## 계약 12 재개 결정 (2026-11-29)

사용자 최신 원문: **“1~4 추천안, 5번 함께 구현”**. S1 로그인 후 이용 신청 버튼을 눌러야 신청; S2 대기 안내·상태 재확인, 승인 시 서재 진입과 결과 알림, 거절 안내; S3 프로필 수집을 켠 설치에서 신청 활성화, 제공된 이메일·인증 여부·이름·사진·전체 ID·신청 시각을 관리자에게 표시하고 누락은 대체 표시; S4 거절 뒤 관리자 해제 또는 직접 추가 전 재신청 불가, 사유 비공개, 제외 회원은 재신청 가능; S5 Google·카카오 등 방식별 직접 선택을 이번 정식 로그인에 포함한다. 계정 가입·비밀번호·코드·약관은 uni-auth, 서비스 접근 승인·알림은 books 담당이다. 기획·E-81·UI 명세 확정, SGI-3 이후 구현, 독립·실제 경로 검증 및 운영 반영까지 승인됐다. uni-auth 33031d2 운영 및 books scope 설정 완료는 사용자 제공 사실이며 문서로 확인한다. 다른 서비스 권한·관리 API 확대, 원격 push, 비용, 파괴적 삭제는 승인되지 않았다. 프로젝트 간 Commander 연락은 이번에 명시적으로 허용됐다. CF-1 보류, svc-login-z 브랜치 보존. 기존 계약의 완료 조건을 유지하며 2번의 신청 시점은 위 S1로 구체화한다.

- SG-1-CONFIRM: main ccf3575 병합·검사 PASS. 확정 기획·E-81·UI 명세 및 경계 정합. 배정 원문 `~/.claude/herdr/handoff/zip-viewer/orchestrator-drafts/assign-SG-1-confirm-2026-11-29.txt`.
- SGI-3: 병합됨 main dd084ba(11-30 02:44, 검사 PASS, 판정 PASS 2a1c116).
- SGI-4: 병합됨 main 2a32cba(11-30 06:52, 검사 PASS, 판정 PASS cb252cb).
- SGI-4D: SGI-5에 흡수(decisions.tsv 11-30 06:5x).
- SGI-5: 병합됨 main 2dae793(11-30 09:44, 검사 PASS, 판정 PASS 7a280c4).
- 계약 12 완료 조건 대조(11-30 09:50): 1~6 충족(decisions.tsv). 7 운영 반영(OPS-6)은 사용자 결정 대기 — A 바이너리만 교체 / B 교체+가입 신청·방식 버튼 켜기.
- 후속: SGI-4 관리자·알림 화면, SGI-5 실제 합성 경로·보존·릴리스 검증, 운영 반영. 확정 명세와 실제 의존성을 기준으로 세부 배정하며 SGI-1·2 중복 구현 금지.

## 시작 계약 12 (가입 신청·관리자 승인·알림, 2026-11-27)

요청(사용자, Commander t15f 경유 11-27 20:40): 최초 요지 "정식 로그인 화면, 최초 회원가입 때 관리자 허가 후 접근, UI 알림 아이콘 → 알림 목록 → 선택 시 관련 처리 화면 이동, 목록에서 알림 해제". Commander가 범위 (1)~(4)를 제시했고 사용자가 "진행해주세요. 기기능은 기획서에도 추가해주세요"로 승인했다: (1) uni-auth 인증을 연결한 정식 로그인·회원가입 화면과 로그인·가입 신청·승인 대기·거절 결과 안내 (2) 처음 가입한 사용자는 승인 대기, 관리자 승인 뒤에만 서재·뷰어·관련 API 접근, 관리자가 신청자 정보를 보고 승인·거절, 기존 허용 회원 접근 유지 (3) 알림 아이콘·본인 알림 목록·선택 시 처리 화면 이동, 관리자에게 가입 승인 요청 알림과 신청자에게 승인·거절 결과 알림 (4) 개별 알림 해제는 본인 목록에서 숨김, 신청 상태는 따로 유지. 함께 승인된 것: 기획·방향 문서 개정, 검증 뒤 운영 반영, uni-auth와의 조율(Commander↔Commander). 승인 아님: 이 범위 밖의 파괴적 변경, push, 비용.

- 완료 조건:
  1. 기획: `docs/service-plan/signup-approval.md`(갈림길, 수용 기준)와 `docs/decisions.md`의 새 판정이 main에 있고, 판정에 승인 근거(11-27 20:40 원문)와, 범위만으로 정해지지 않아 따로 물은 제품 선택의 답(일시·원문)이 있다. intent.md의 경계·승인 문장이 확정된 문안으로 고쳐져 있다. (intent.md '사용자 승인': 계약에서 벗어나는 변경은 판정 초안을 사용자가 확정한 뒤 코드에 반영한다.)
  2. 가입 신청: 허용 목록에 없는 사용자가 uni-auth 인증을 마치면 기획이 정한 방식으로 신청이 남고 승인 대기 안내를 본다. 승인 전에는 서재·뷰어와 관련 API가 모두 거부된다(대기자에게 열린 끝점은 기획이 이름으로 열거한 것뿐 — 끝점 전수 테스트).
  3. 승인·거절: 관리자가 신청자 정보를 보고 승인·거절한다. 승인된 사용자는 서재·뷰어에 들어가고, 거절된 사용자는 결과 안내를 본다. 관리자가 아닌 세션의 승인·거절·타인 신청 조회는 거부된다.
  4. 알림: 아이콘, 본인 알림 목록, 알림을 고르면 처리 화면으로 이동. 관리자에게 가입 신청 알림, 신청자에게 승인·거절 결과 알림. 해제는 그 사용자의 목록에서만 숨기고 신청 상태를 바꾸지 않으며, 다른 사용자의 목록과 서버 재시작 뒤에도 그대로다. 남의 알림을 읽거나 해제할 수 없다.
  5. 보존: 기능을 올리기 전의 데이터로 기동해도 기존 허용 회원(설정·DB)의 접근·관리자 판정·진행률이 그대로다. password·무인증 모드는 그대로다. books는 비밀번호·자체 계정을 저장하지 않는다.
  6. main 최종 SHA에서 전체 검사 PASS, 합성 oidc 라운드가 '가입 → 승인 대기 → 관리자 알림 → 처리 화면에서 승인·거절 → 신청자 결과 → 접근'과 알림 해제의 격리·지속을 실바이너리로 돌아 PASS, 합성 라운드 PASS, 릴리스 크기 예산 통과.
  7. 운영 반영: 백업 → 빌드·재시작 → 실제 응답 확인. uni-auth 쪽 선행 변경이 필요하면 Commander 경로로 요청했고 그 완료가 운영에서 확인된 뒤에만 그 변경에 기대는 설정을 켠다.
  8. 최종 보고에 실행 확인·추론·미확인, 사용자 조작 없이는 확인할 수 없는 것(실계정 가입·승인), 남은 위험이 있다.
- 허용 범위: 인증·회원 서버 코드와 테스트, `web/`, 합성 e2e, 방향 문서(기획·판정·계약 문서, 확정 뒤 intent.md), `docs/progress`. 금지: uni-auth 저장소·설정·DB 쓰기와 그쪽 세션에 직접 연락, 자체 비밀번호·계정 저장, push, 비용, 범위 밖의 파괴적 변경, 실계정 로그인, `.worktrees/svc-login-z`에 쓰기.
- 탈출 조건: 승인 범위 (1)~(4)와 조건만으로 정해지는 것은 다시 묻지 않고 진행한다(Commander 11-27 20:44: 같은 내용의 판정 확정·경계 개정을 이유로 중복 승인을 요청하지 않는다. 기술 선택은 제약과 검증으로 정한다). 범위만으로 정해지지 않는 제품 선택은 선택지·추천·영향을 묶어 한 번에 올리고, 그 답에 따라 결과가 달라지는 단계만 답을 기다린다. uni-auth 선행 변경이 꼭 필요한데 답이 없으면 그 단계만 멈추고 나머지는 계속한다. 같은 작업이 재배정 2번과 재계획 뒤에도 수용 기준을 통과하지 못하면 [차단].
- 묶음:
  - SG-A(기획): SG-1 — 일반(문서만), worker-2 t15r(E-79·E-80·internal/auth·httpapi 맥락), `.worktrees/sg-1`. 산출물: 기획 문서, 판정 초안(E-81, 사용자 확정 전), 사용자 결정 요청 목록(handoff `requests/sg-1-user-decisions-2026-11-27.md`), 필요하면 uni-auth 요청서 초안, 진행 기록. 수용 기준 a~e와 답해야 할 17항목은 handoff `assign/worker-2/SG-1.txt`(초안 `orchestrator-drafts/assign-SG-1-2026-11-27.txt`). 병합은 사용자 확정을 반영한 뒤.
  - SG-A 결과(11-27 21:22): [완료] SG-1 받아들임(611aef0, 검사 PASS). 사용자 결정 5건(S1~S5)을 Commander에 전달했고 답을 기다린다. uni-auth 선행 필수 변경은 없다(사실 확인·선택 개선 요청서는 Commander가 21:22 uni-auth Commander에 전달).
  - SG-B(구현, 의존 묶음 — worker-2에 순서대로). 작업 ID는 스펙의 기준 번호 SG-n과 섞이지 않게 SGI-n으로 쓴다. 스펙 §10의 분할을 사용자 결정 S1~S5와 MB-4 병합에 맞춰 다시 잘랐다. MB-4가 바꾸는 파일(`web/src/features/auth/**`, `web/src/api/queries.ts`·`types.ts`, `web/src/router.tsx`, `web/e2e/14-oidc.spec.ts`, `scripts/e2e/e2e-oidc.sh`, `docs/ui-spec.md`, `internal/httpapi/members.go`)에 닿는 작업은 MB-4 병합 뒤에 시작한다.
    - SGI-1(진행, 11-27 21:25 배정): 일반, 독립 검증. 설정 키 `auth.oidc.signup_requests`(기본 꺼짐), auth.db 신청·알림 저장, 전이·상한(50건)·만료(30일)·보존(90일·200건), 본인 격리, 되돌리기 실행 확인, arch 개정. 바꿀 곳: `internal/config`, `internal/auth/oidc`, 기동 연결 지점, `docs/arch-backend.md`. 수용 기준 1~12는 handoff `assign/worker-2/SGI-1.txt`. 의존: SG-1(그 위에 쌓음). S1~S5와 무관.
    - SGI-2(대기): 관리자 신청 API(목록, 승인 = 회원 추가, 거절)와 알림 API, `/api/auth/status`의 안 읽은 개수, `types.ts` 계약. 수용 기준: 스펙 SG-9·SG-10·SG-11·SG-12(서버 쪽)·SG-18(API 404). 의존: SGI-1, MB-4 병합. S3(신청자 정보 필드)·S4(거절 기록 지우기)에 걸린 끝점은 답 뒤.
    - SGI-3(진행, r2): 콜백 분기, 서버 화면(로그인의 가입 진입, 신청·대기·거절·상한), `apply`·`withdraw`, 신청자 프로필 수집·삭제, 기동 검사. 수용 기준: 스펙 SG-1~SG-8·SG-15~SG-17. 의존: SGI-2, 사용자 결정 S1~S5 및 SG-1-CONFIRM.
    - SGI-4(대기): 화면 — 알림 아이콘·목록·이동, 설정 › 회원의 가입 신청 칸, 세션 감시에 알림 포함. 수용 기준: 스펙 SG-12~SG-14·SG-19. 의존: SGI-2, MB-4 병합.
    - SGI-5(대기): 합성 oidc 라운드의 새 시나리오(스펙 SG-21)와 기존 시나리오 통과, 되돌리기(스펙 SG-20), 크기 측정·예산 조정(스펙 SG-22, E-78). 의존: SGI-3·SGI-4.
    - SGI-6(완료 — 별도 작업 없이 SG-1-CONFIRM a841699·ccf3575, SGI-3 86ae68a에 흡수, 12-03 대조): 확정 반영 문서 — intent.md(스펙 부록 A), prd·ui-spec·member-management가 E-81을 가리키게, E-74·E-79·E-80 본문의 개정 표시. 의존: 사용자 결정, ui-spec은 MB-4 병합 뒤.
    - 그 뒤 운영 반영(완료 조건 7): 백업 → 빌드·재시작 → 키 켜기(S3 추천안이면 uni-auth scope 등록이 운영에서 확인된 뒤) → 실제 응답 확인.
  - 겹치는 기존 작업: `.worktrees/svc-login-z`(933fc17, 11-22 'E-80 초안: oidc 자체 로그인 화면의 방식 버튼과 start 방식 인자' — 이 Orchestrator가 배정하지 않은 사용자 확정 전 초안, docs/decisions.md +98줄). SG-1이 읽고 흡수·분리·폐기 가운데 추천을 낸다. 그 브랜치를 어떻게 할지는 사용자 확정 항목이다(Commander에 물음).

## 시작 계약 11 (회원 식별 정보 표시: 이메일·로그인 제공자·아바타, 2026-11-27)

**완료 선언 11-29 — 모든 작업 병합됨(MB-2~MB-6·SZ-1·OPS-4·FB-1·OPS-5), 최종 보고 handoff `final-report-contract-11-2026-11-29.md`. 남은 것은 실계정 왕복 확인뿐이다(미확인 — 연결된 인증 브라우저·계정 접근이 없어서이고, 금지된 것은 비밀번호·쿠키·프로필 추출이다. 아래 허용 범위의 "실계정 로그인" 금지를 정상 브라우저 로그인 전체의 금지로 읽지 않는다 — Commander 11-29 00:55).**

요청(사용자, Commander t15f 경유 11-27 12:27, 스크린샷 `~/사진/스크린샷/스크린샷 2026-11-27 12-25-51.png`): "회원정보를 이렇게 추가해야한다면 사용성이 너무 떨어져요. 최소 사용자의 ID정보가 정확히 나왔으면 합니다. email," / "email, oauth 제공자.. 정도는 알려주세요." / "더불어 아바타 이미지도 같이 표시해주세요." / (12:29) "기본 UI에 나의 로그인 정보 (아바타, 이름) 정도는 표시해주세요. 로그인/아웃 근처로 하면 좋을듯합니다." 조건(Commander 정리): 신뢰할 수 있는 원본(인증된 claims, 기존 승인된 조회 경로)만 쓰고 sub·이메일 도메인으로 추측하지 않는다. 제공자(Google·GitHub 등)는 OIDC issuer(uni-auth)와 구별한다. 정보가 없는 기존 회원은 '확인 불가'와 갱신 경로를 보인다. sub 기반 접근 권한·진행률 연결 보존, 임의 계정 생성·인증 완화 없음, 개인정보를 불필요하게 로그에 남기지 않음, 이메일 기반 외부 아바타 서비스·임의 이미지 검색 금지. 새 uni-auth 관리 API 연동·인증 계약 변경·런타임 의존성·외부 설정 변경·새 CSP 허용·서버 프록시/캐시가 필요하면 근거·최소안·영향을 먼저 상신하고, 그와 무관한 회원 UI 개선은 계속한다.

- 완료 조건:
  1. 조사 기록(MB-1)이 있고, 지금 앱이 요청·저장·표시하는 식별 정보와 uni-auth가 실제로 주는 claims(이메일, 로그인 제공자, 아바타)·scope가 근거와 함께 적혀 있다.
  2. 회원 관리 화면에서 회원별 이메일·로그인 제공자·아바타가 신뢰할 수 있는 원본의 값으로 보이고, 값이 없는 회원은 '확인 불가'와 갱신 방법이 보인다. 아바타는 있음·없음·로드 실패 세 경우 모두 일관되게 보인다(기본 아바타).
  2-1. 기본 앱 UI의 로그인·로그아웃 가까이(데스크톱 사이드바, 모바일 서랍)에 지금 로그인한 본인의 아바타와 표시 이름이 보인다(관리자·일반 회원 모두, 이름·사진이 없으면 명확한 대체 표시). 세션 없는 화면에 타인의 프로필이 나가지 않는다. 계정 전환·프로필 편집은 넣지 않는다. password·무인증 모드는 기존 그대로다.
  3. 목록에서 회원을 구별할 수 있고 전체 ID를 확인할 수 있다. 추가 입력에 무엇을 어디서 확인해 넣는지 안내와 검증이 있고 빈 입력에 브라우저 기본 안내만 뜨지 않는다.
  4. 보존: sub 기반 허용·관리자 판정(MC-1~MC-16의 기존 테스트), 진행률 연결, password·무인증 모드 동작이 그대로다. main 최종 SHA에서 전체 검사 PASS, 합성 oidc 라운드와 합성 라운드 PASS(실제 회원 추가·목록 경로 포함), 릴리스 크기 예산 통과.
  5. 계약 변경이 필요한 항목(scope 확대, 스키마 버전, CSP, 서버의 외부 요청, uni-auth 관리 API)은 승인된 것만 들어갔고 나머지는 상신돼 있다. 방향 문서(E-74·E-79·member-management.md·arch-backend) 개정이 구현과 같은 병합에 있다.
  6. 최종 보고에 실행 확인·추론·미확인, 사용자 조작 없이는 확인할 수 없는 것(운영 실계정 로그인 뒤 표시), 운영 반영 필요 여부가 있다.
- 허용 범위: 회원 관리 UI(`web/`), 회원·인증 서버 코드와 테스트, 합성 e2e, 관련 방향 문서의 해당 조항, `docs/progress` 기록. 금지: uni-auth 코드·설정·DB 쓰기와 관리 API 호출, 운영 서버 빌드·재시작(운영 반영은 그때의 사용자 지시), Cloudflare, push, 실계정 로그인, 이름 등 요구 밖 프로필 항목.
- 탈출 조건: 조사 결과 이메일·제공자·아바타 가운데 지금 계약으로 얻을 수 없는 것이 있으면 그 항목만 멈추고 결정·선택지·추천·영향을 상신한다. 같은 작업이 재배정 2번 뒤에도 수용 기준을 통과하지 못하면 [차단].
- 묶음:
  - MB-A(조사): MB-1 — 경량, 읽기 전용, 커밋 없음, worker-3 t15s(L-1·L-2로 인증 UI·합성 oidc e2e 맥락, ctx 88k). 산출물 handoff `research/mb-1-member-identity.md`. 배정문 handoff `orchestrator-drafts/assign-MB-1-2026-11-27.txt` + 아바타 보완 `note-MB-1-2026-11-27-avatar.txt`.
  - MB-A 결과(11-27 12:35): books는 scope=openid만 요청하고 sub만 받는다(E-74 Q7·§2.5·§2.13). 이메일·이름·사진은 uni-auth /userinfo(email·profile scope)에서만 나오고 uni-auth는 요청 scope ∩ 클라이언트 등록 scope만 준다(books 등록은 openid·offline_access로 기록, 운영 실측 미확인). 실제 제공자 이름을 주는 claim은 없고 amr(fed/pwd)까지만이다. 사진은 외부 CDN 주소이고 CSP img-src self가 막는다. 스크린샷의 두 회원은 설정 파일 고정 회원이다(members 0행).
  - MB-B(구현 1단계, 계약·스키마 불변): MB-2 — 일반, 독립 검증, worker-3(이어서), `.worktrees/mb-2`. 전체 ID 보기·복사, 추가 입력 안내·앱 검증, 추가 시각·추가한 사람, 403 화면 ID 선택·문구, 기본 아바타 컴포넌트, 사이드바·서랍 본인 행(기본 아바타 + ID 축약). 수용 기준 20개는 handoff `assign/worker-3/MB-2.txt`(초안 `orchestrator-drafts/assign-MB-2-2026-11-27.txt`). 방향 문서는 바꾸지 않는다(ui-spec의 계정 영역 절과 E-74 개정은 MB-3에서).
  - 사용자 결정(11-27 12:38): D1 예 · D2 b · D3 다 전체 승인. 승인 범위에 관련 방향 문서 개정, uni-auth 선행 변경(books 등록 scope email·profile, 제공자 claim 코드 변경) → books scope 활성화 순서의 운영 반영(빌드·재시작), DB·설정 백업이 들어 있다. 승인 아님: uni-auth 관리 API 권한 확대, 이메일 검색 추가.
  - MB-U(uni-auth 선행 변경, 다른 프로젝트): zip-viewer 세션은 uni-auth에 쓰지 않는다. 요청서 handoff `requests/uni-auth-profile-claims-2026-11-27.md`(R1 등록 scope, R2 '이번 로그인에 쓴 제공자' claim, R3 사실 확인 6건, R4 순서)를 Commander t15f 경로로 uni-auth Commander t15j에 넘긴다. books는 제공자 claim이 없어도 '확인 불가'로 동작하게 만들어 uni-auth 배포 일정이 books 반영을 막지 않게 한다. 운영 scope 활성화는 R1이 운영에서 확인된 뒤에만 한다.
  - MB-D(운영 반영): MB-2·MB-3 병합 뒤 user.db·설정 백업 → 빌드·재시작 → (R1 확인 뒤) shelf.books.yaml의 요청 scope 활성화 → 실제 응답 확인. 승인됨(11-27 12:38).
  - MB-C(구현 2단계, 승인됨) — 셋으로 나눈다:
    - MB-3 = 서버 쪽(프로필 수집·저장·제공). 일반, 독립 검증, worker-2 t15r(internal/httpapi 맥락, MW-6), `.worktrees/mb-3`, MB-2와 병렬(파일 겹침 없음: web/·web/e2e·loginpage.go를 건드리지 않는다). 요지: 요청 scope는 설정(기본 openid — 켜지 않으면 변경 전과 같다), userinfo(sub 일치 검사, 실패해도 로그인 성공), 저장은 표시용 캐시로 보고 **user.db 스키마를 올리지 않는다**(auth.db 쪽 — 옛 바이너리로 되돌릴 때 백업 복원이 필요 없게. 실행으로 확인 못 하면 [차단]), 사진은 허용 호스트 설정이 있을 때만 받아 재인코딩해 같은 출처로 제공(SSRF 방어 규칙별 실패 테스트, 원격 주소는 API에 안 나감), status·members 응답 필드, 제공자 필드는 자리만(읽는 코드는 MB-5), fakeoidc·oidctest 확장, E-74 Q7·§2.5·§2.13·§2.19·§2.6 개정과 새 결정 항목, arch-backend §7. 수용 기준 27개는 handoff `assign/worker-2/MB-3.txt`.
    - MB-4 = 화면 표시(회원 목록·본인 행의 이메일·이름·사진·제공자, '확인 불가', ui-spec 계정 영역 절, 수집을 켠 구성의 합성 e2e). MB-2·MB-3 병합 뒤, worker-3 이어서.
    - MB-5 = 제공자 claim 읽기. uni-auth의 claim 계약(MB-U R2)이 온 뒤. 그 전에는 '제공자 확인 불가'.
  - 완료 조건 개정(사용자 11-28 02:30·02:33, Commander 경유): 2-1의 '로그인·로그아웃 가까이(데스크톱 사이드바, 모바일 서랍)'를 **앱 상단 헤더 오른쪽**으로 바꾼다 — 사진·이름(없으면 이메일)·로그아웃이 데스크톱·모바일 모두 헤더 오른쪽에 함께 있고 사이드바·서랍에 중복이 없으며, 뷰어는 자기 상단 바에서 같은 동작을 한다. 일반 기본 UI의 본인 표시에 내부 sub/UUID를 기본 표시로 쓰지 않는다(이름 → 이메일 → 사람이 이해하는 상태와 다시 로그인 안내, ID 자동 대체 없음). 로그아웃 저장 대기·30초 뒤 명시적 포기·다른 탭 프로필 잔류 방지는 보존. 관리자 회원 관리의 전체 ID 보기·복사는 유지.
  - MB-E(본인 표시·로그아웃 자리, 사용자 11-28): **MB-6 병합됨 main d0b5c21(11-28 23:43, 재계획 r5에서 PASS). OPS-5 병합됨 main 51bd9aa(11-29 00:24, 운영 재시작 11-28 23:53, Commander 답 (A)).** 앞: MB-6 — 일반, 독립 검증, worker-3 t15s(MB-2·MB-4·MB-5 맥락), `.worktrees/mb-6`, 11-28 02:35 배정(r2). 기준 17개는 handoff `assign/worker-3/MB-6.txt`(초안 `orchestrator-drafts/assign-MB-6-2026-11-28-r2.txt`). 병합 뒤 OPS-5(운영 반영 — MB-5·MB-6·SGI-2(꺼진 채)·FB-1을 한 번의 재시작으로, worker-1, 초안 `orchestrator-drafts/assign-OPS-5-2026-11-28.txt`). 계약 11의 최종 [완료]는 OPS-5까지 본다.
  - MB-D 후속: FB-1 = 만료 세션 prompt=none 재인가의 consent_required·interaction_required 폴백 상시 테스트(테스트만, 일반, 독립 검증, worker-1 t15h, `.worktrees/fb-1`, 11-28 01:30 배정, **병합됨 main ba8ee8f 02:47**). OPS-4가 운영 scope를 넓혀 이 폴백이 실제 로그인 경로가 됐고 OPS-4에서는 임시 테스트로만 확인했다. 의존 없음(MB-5는 main dd43133). 배정문 handoff `orchestrator-drafts/assign-FB-1-2026-11-28.txt`. 계약 11의 최종 [완료]는 FB-1 병합까지 본다.

## 시작 계약 10 (modern-web-guidance 참조 개선, 2026-11-22)

요청(사용자, Commander t142 경유 11-22 02:11): "https://github.com/googlechrome/modern-web-guidance 의 지침을 참조하여 우리 frontend, app 등을 개선해주세요." 조건(같은 메시지): 조사·수정·검증은 워커, 참조 버전/SHA·지침 링크를 근거로 남김, 불필요한 전역 설치·하네스/지침 덮어쓰기 금지, 기존 브라우저 지원·제품 계약 보존, 실제 동작 검증·독립 검증·병합까지, 가역적인 개선은 자율 진행, 계약 변경 등 승인 필요 결정만 상신.

- 완료 조건:
  1. 조사 기록(MW-1)이 main에 있고, 참조한 저장소의 커밋 SHA와 읽은 지침의 고정 링크, 개선 후보 표, 미적용 목록과 사유가 있다.
  2. 조사 기록의 후보가 모두 셋 중 하나로 닫힌다: 병합됨(수용 기준의 확인 명령 통과, 코드 변경이면 독립 검증 PASS) / 미적용(사유 기록) / 사용자 승인 대기로 상신.
  3. 보존: main 최종 SHA에서 전체 검사(`make lint && make test && make web-gates`) PASS와 합성 라운드 `make e2e-synthetic` PASS(스캔→서재→뷰어 실제 사용 경로). HTTP 계약(`docs/arch-backend.md` §7)·prd 요구사항·브라우저 지원 범위·CSP·릴리스 크기 예산을 바꾸는 변경이 승인 없이 들어가지 않았다(병합 커밋의 `git diff --stat`으로 확인).
  4. 하지 않은 것: 3차 네 기능·이미지 표시 보정·L-1 착수, `:9909` 요청·재시작·쓰기, push, 배포, 전역 설치, 지침·하네스 파일 변경.
  5. 최종 보고에 적용한 개선, 미적용 사유, 실행 확인·추론·미확인 구분, 잔여 위험이 있다.
- 허용 범위: `web/`(SPA 코드·테스트·설정), SPA를 내보내는 서버 코드 가운데 HTTP 계약 밖 부분, 작업별 `docs/progress` 기록. 금지: 위 4의 항목, 방향 문서 변경(필요하면 상신), 새 런타임 의존성, `work/l-1`·`.worktrees/l-1` 변경.
- 탈출 조건: 후보가 계약·요구사항·브라우저 지원 축소·새 의존성·크기 예산 64 MiB를 건드리면 그 건만 멈추고 상신. 같은 작업이 재배정 2번과 재계획 뒤에도 수용 기준을 통과하지 못하면 [차단].
- 묶음:
  - MW-A(조사): MW-1 — 경량, 문서 한 파일, 독립 검증 없음, worker-1. 바꿀 파일 `docs/progress/<시각>--modern-web-guidance-audit.md`. 수용 기준은 handoff `assign/worker-1/MW-1.txt`.
  - MW-A 결과(11-22 02:20): MW-1 병합 main acec5fa. 기록 `docs/progress/2026-11-22T02-17-13+0900--modern-web-guidance-audit.md`, 참조 SHA 64a6d708(v1.0.1). 후보 4건.
  - MW-B(구현, 계약 영향 없음): MW-2 = C1(명령 팔레트의 조합 중 Enter) + C2(뷰어 현재 쪽 fetchpriority high·선읽기 low) — 일반, 독립 검증, worker-1(이어서), `.worktrees/mw-2`. 두 후보는 파일이 겹치지 않지만 관문(전체 검사·독립 검증)을 한 번으로 줄이려고 한 [배정]으로 묶었다. 바꿀 파일: `web/src/features/overlays/CommandPalette.tsx`, `web/src/features/viewer/PageFrame.tsx`·`PageStage.tsx`·`usePrefetch.ts`, 각 테스트, `web/e2e/02-palette.spec.ts`·`04-viewer.spec.ts`. 수용 기준 8개는 handoff `assign/worker-1/MW-2.txt`(조합 중 Enter 무선택, 일반 Enter 유지, 실제 브라우저 확인, 모드별 fetchpriority, 선읽기 low, 실제 요청 우선순위 값, 화면 변화 없음, 범위).
  - MW-C(측정 먼저, Commander 02:22 지시: 승인을 묻기 전에 가역적인 조사·검증으로 구체적 결과를 만든다): MW-3 = C4 Trusted Types CSP의 report-only 측정(임시 합성 환경, 양성 대조, 0건이면 강제 실행 1회, 제안 diff), MW-4 = C3 네이티브 dialog의 현재 동작 재현·계약 유지 대안·전환 비용 — 경량(병합 산출물은 docs/progress 기록 두 파일, 프로토타입은 병합 안 함), 독립 검증 없음, worker-2 t147, `.worktrees/mw-3`. 수용 기준 12개는 handoff `assign/worker-2/MW-3.txt`. 결과에 따라 후보별로 닫는다: 반영 제안이면 방향 문서 변경 직전에 상신, 계약을 유지하는 대안이면 구현 작업으로 배정, 아니면 미적용. 이 측정은 CSP 변경·dialog 전환·L-1의 승인이 아니다.
  - MW-C 결과(11-22 05:20, work/mw-3 ebe780b 검토): C4 — Chrome 157 report-only 위반 0건(양성 대조 4/4), 강제 헤더 합성 라운드 286 통과 → 조건부 반영 제안. `docs/arch-backend.md` §8.4 변경이라 사용자 승인 요청(05:2x 상신). 승인되면 MW-6(일반, 독립 검증: middleware.go·api_test.go·arch-backend §8.4, 제안 diff는 측정 기록)로 배정. C3 — 사용자 결함은 '오버레이를 연 채 뒤로 가기 하면 주소만 바뀌고 오버레이가 남음' 하나, dialog 전환은 이것을 고치지 않고 안드로이드 제스처 이점은 미확인 → 전환은 미적용으로 닫음.
  - MW-D(구현, 계약 유지): MW-5 = 경로가 바뀌면 열린 오버레이를 닫는다 — 일반, 독립 검증, worker-2(MW-3 [완료]를 받아들인 뒤 이어서), `.worktrees/mw-5`. 바꿀 파일: `web/src/store/ui.ts`, 경로 구독 컴포넌트 하나, 테스트, e2e spec 하나. work/l-1 파일(App.tsx 등)과 MW-2 파일은 건드리지 않는다. 수용 기준 6개는 handoff `assign/worker-2/MW-5.txt`(뒤로 가기 뒤 오버레이 0개, 인증 흐름 오버레이 유지, 같은 화면 안 주소 변화에는 유지, 앞으로 가기에서 안 열림, 화면 변화 없음, 범위). MW-2와 파일이 겹치지 않아 의존 없음.
  - MW-B·MW-D 결과(11-22): MW-2 병합 main 58b9f5f(판정 45b6fbd PASS, 검사 PASS), MW-5 병합 main 16f4a74(판정 cbb0288 PASS, 검사 PASS).
  - MW-E(최종 검증, 완료 조건 3): MW-F = main aee5e7d 합성 라운드 확인(검증만) — 2회 모두 픽셀 기준선 한 장(step-06-6c-viewer-rtl-spread-mobile-400)이 회차마다 다른 해시로 실패(11-22 16:23 [차단]). MW-7 = 그 비결정의 원인 확인·수정 — 일반, 독립 검증, worker-1(11-23 새로 띄움 t15h), `.worktrees/mw-7`. 바꿀 파일: `web/e2e/04-viewer.spec.ts`·`web/e2e/shelf.ts`, 제품 결함일 때만 `web/src/features/viewer/ThumbnailStrip.tsx`와 테스트, `docs/progress` 기록 한 파일. 기준선 파일(`docs/pixel-baseline`)은 바꾸지 않는다. 수용 기준 5개는 handoff `assign/worker-1/MW-7.txt`(재현과 원인 판정, 고정 대기 없는 수정, 연속 10회 기준 일치, 고친 SHA에서 `make e2e-synthetic` 끝 코드 0, 범위). MW-7의 합성 라운드 PASS를 완료 조건 3의 근거로 쓴다. 의존: MW-F 결과. 진행 중인 다른 작업과 파일 겹침 없음.
  - MW-C 승인(11-23 01:30 사용자 결정 A): MW-6 = CSP 끝에 `; require-trusted-types-for 'script'` — 일반, 독립 검증, worker-2(새로 띄움 t15r), `.worktrees/mw-6`. 바꿀 파일: `internal/httpapi/middleware.go`, `api_test.go`(필요하면 `security_test.go`), `docs/arch-backend.md` §8.4 한 문장. 수용 기준 6개는 handoff `assign/worker-2/MW-6.txt`(헤더 문자열, 실바이너리 헤더, 양성 대조, MW-7 병합 뒤 합성·oidc 라운드, 문서 일치, 범위). 의존: 합성 라운드만 MW-7 병합 뒤. 병합 순서 MW-7 → MW-6. MW-6의 합성 라운드(main 끝 + MW-6)를 완료 조건 3의 최종 근거로 쓴다.
  - MW-E·MW-C 결과(11-23): MW-7 병합 main cef818f(판정 PASS, 04:27), MW-6 병합 main c51bc07(판정 88c0455 PASS와 patch-id 일치, 전체 검사 PASS c51bc07, 07:35). 완료 조건 3의 합성 라운드 근거는 88c0455(= main 1a4d393 + MW-6, c51bc07과 차이는 docs/status뿐)의 E2E PASSED. 끝난 행은 completed.md.
  - 미적용 항목과 사유는 조사 기록의 "적용하지 않을 항목" 표에 있다.

## 시작 계약 9 (이미지 표시 보정 제안 보관, 2026-11-22)

요청(사용자, Commander t142 경유 11-22 01:49·01:50): "이 기능은 다음에 구현합니다. 방금 제안내용을 키핑해주세요." 그리고 지속 지시: "오케스트레이터는 자신의 역할에 충실하게. 실제 업무는 워커에게. 환경 설정을 직접 수행한 예외를 이후 실제 작업에 확대하지 마세요."

- 완료 조건: 제안이 `docs/progress/2026-11-22T01-50-13+0900--image-display-correction-proposal.md`로 main에 있고, 저장할 내용 다섯 묶음(1차 범위·후속 후보·첫 범위 제외·착수 전 검증·경계 승인 필요)이 모두 들어 있으며, E-77 확정·착수·범위 승인이 아님을 적었다. 상태판 후속 후보에 그 기록의 링크가 있다.
- 허용 범위: 그 기록 파일 하나(워커), `docs/status/*`·세션 장부(Orchestrator). 금지: 코드, 방향 문서, 운영 환경 변경, push.
- 탈출 조건: 보관하려면 방향 문서를 고쳐야 한다는 판단이 서면 멈추고 보고.
- 작업: IMG-1(경량, 묶음 IMG, 의존 없음, worker-1 t146, `.worktrees/img-1`). Orchestrator가 01:50에 메인 체크아웃에 쓴 미커밋 초안을 워커가 이어받아 대조·수정·커밋한다. 수용 기준은 세션 handoff의 `assign/worker-1/IMG-1.txt`.
- 결과(11-22 01:53): IMG-1 병합 main df0c1bb, 상태판 미확정 사항에 기록 링크. 병합 뒤 전체 검사는 하네스가 뒤에서 돌린다.

## 시작 계약 8 (환경 설정, 2026-11-22)

요청(사용자, Commander t142 경유 11-22 01:27): "지침에 따라 환경을 설정. 프로젝트 지침과 intent.md를 확인하고 필요한 개발·하네스 환경을 설정한 뒤 실제 확인 근거와 함께 보고. 기존 작업과 사용자 서버(:9909)는 보존."

- 완료 조건:
  1. 개발 환경: `web/` 의존성이 잠금 파일과 같고(`pnpm install --frozen-lockfile` 변경 없음), Makefile `GOENV`로 `go build ./...`와 `go mod verify`가 통과하고, Playwright가 쓰는 chrome 채널이 실제로 뜬다.
  2. 하네스 환경: 역할 환경 변수·PATH·hook 등록·감시자가 살아 있고, 세션 장부와 상태판이 `hc`로 본 실제 세션 상태와 같다.
  3. 보존: `git status` 깨끗함, `work/l-1`(5f91fdc)과 `.worktrees/l-1`이 그대로, `:9909`에 대해 시작·재시작·쓰기를 하지 않았다.
- 허용 범위: 의존성 설치, 읽기 전용 확인, `docs/status/*`·세션 장부·대기열 표시. 금지: 코드·방향 문서 수정, `:9909` 기동·재시작·쓰기, push, 브랜치·worktree 삭제, `make build`(사용자 운영 바이너리 덮어쓰기).
- 탈출 조건: 설치가 잠금 파일이나 전역 도구를 바꿔야만 끝날 때, 보존 대상이 이미 달라져 있을 때 → 그 건만 멈추고 보고.
- 등급: 경량(코드 변경 없음). 워커를 띄우지 않고 Orchestrator가 직접 확인한다. 전체 검사는 돌리지 않는다(마지막 전체 검사 PASS 69ff55a 뒤 변경은 `.agents`·`.claude`·`.codex`·`AGENTS.md`·`docs/status`뿐, 11-10 사용자 지시 "전체 게이트는 릴리스·공개 계약 변경에만").
- 결과(11-22 01:35): 1·2·3 충족. 근거는 decisions.tsv 11-22 줄. 미확인: main d3a0bc7의 전체 검사(기록 NONE). 사용자 몫: `:9909` 리스너 없음(11-21 17:40 재부팅 뒤) — 기동은 `scripts/start.sh`.

## 시작 계약 7 (사용자 답 2026-11-12: U-R3c·회원관리 C·정리 승인·E-70)

요청(사용자 답, Commander 경유 11-12): 1 "U-R3c 적용했습니다" → 공개 검증·독립 검증. 2 "회원관리 확장 C" → 앱 내 회원관리(E-74 변경, 결정 기록). 3 "모두 승인" → main push, 옛 worktree 5개·damaged-zip-salvage·.backup-harness/·shelf.books.yaml.bak-* 삭제(대상 확인 뒤). 4 E-70 → 사용자 정정: "문제가 없다면 넘어가요"(이슈 없음으로 닫음). 5 "코덱스를 더 쓸 수 있습니다" → 단가 답 아님.

- 완료 조건:
  1. U-R3c: books.betterax.net 공개 검증 기록(비인증 차단·우회 없음·허용 목록 설정·로그인 기록·기존 서비스 무변경)이 main에 병합되고 독립 검증 PASS.
  1a. U-R3c의 운영 로그인 1회 확인은 분리: L-1(로그아웃) 병합 뒤 재확인(U-R3c-login). 그전에는 U-R3c 기록에 미확인 위험으로 둔다.
  1b. L-1: 서재·뷰어에서 로그아웃 진입점과 로그아웃됨 화면(다시 로그인 가능)이 합성 oidc e2e로 확인되고 독립 검증 PASS 뒤 병합(최우선).
  2. H-1: origin/main..main 0, 옛 worktree 5개·damaged-zip-salvage·백업 3개 없음(대상 확인 기록 포함).
  3. M-C: 스펙 승인됨(11-12, 추천안 A). E-79 BINDING·intent·prd·arch 개정 + docs/service-plan/member-management.md MC-1~MC-16이 main에서 통과(Go 테스트·oidc 합성 e2e·크기 예산), 독립 검증 PASS 뒤 병합. L-1 다음 순서.
  4. E-70: 닫힘 — 사용자 정정 11-12 "문제가 없다면 넘어가요"(이슈 없음).
- 허용 범위: U-R3c 읽기 전용(운영 변경 금지), H-1 승인된 4건만, M-C 문서만(구현은 스펙 승인 뒤). 금지: 운영 서버·cloudflared·uni-auth 쓰기, 강제 push, 승인 밖 삭제.
- 탈출 조건: 공개 검증에서 데이터 노출·우회 발견 → [차단](운영 조치는 사용자). 정리 대상이 확인 조건과 다름 → 그 건만 보류·보고.
- 묶음: U-R3c(worker-1 t9y) / H-1 → M-C1 스펙(worker-2 t9z, 이어서). 서로 파일 겹침 없음.
- L-1 재배정(11-23 01:33, 사용자 결정 11-23 01:30 A: 단일 버튼 설계 유지): worker-3(새로 띄움 t15s), `.worktrees/l-1`을 main에 rebase한 뒤 두 지적(상단바 숨김과 무관한 지연 안내·버튼 1탭, 버튼 포커스의 Space·Enter)을 고친다. 수용 기준 9개는 handoff `assign/worker-3/L-1.txt`. MW-7·MW-6과 파일 겹침 없음(배정문 금지 목록으로 나눔). 합성 라운드만 MW-7 병합 뒤. 병합 순서는 MW-7 → MW-6 → L-1. 그 뒤 U-R3c-login(사용자 운영 반영 뒤).
- L-1 결과(11-23 07:3x): [완료] 11d57f2 받아들임(검사 PASS, 독립 검증 PASS 재실행분, oidc 16 통과, 합성 289 통과). MW-6 병합 뒤 [병합] 지시. 병합 뒤 사용자 운영 반영 → U-R3c-login.
- L-1 병합(11-23 08:03): main c6282e1, 전체 검사 PASS. 완료 조건 1b 충족. 남은 1a(U-R3c-login)는 사용자 운영 반영 뒤.
- OPS-1(11-23 19:5x, 사용자 요청 11-23 19:50 "운영반영해줘요" — 이 반영 한 번에 한한 재시작 승인): 운영 인스턴스 빌드·재시작 + 완료 조건 1a(운영 로그인 기록 재확인, 옛 U-R3c-login 흡수). 일반, 코드 변경 없음(독립 검증 없음), worker-3(L-1 맥락, 이어서), 기록 커밋만 `.worktrees/ops-1`. 수용 기준 6단계는 handoff `assign/worker-3/OPS-1.txt`(사전 대상 확인, 빌드, 재시작 1회, 재시작 뒤 revision·공개 응답·CSP·로그아웃됨 화면·로그, 로그인·로그아웃 기록, 기록 한 파일). 범위 밖: L-2, push.
- OPS-1 결과(11-23 20:51): 운영 재시작 끝(c64d036), 기록 병합 main 941c9c9. 완료 조건 1a의 운영 로그인 기록 확인 끝(재시작 뒤 로그인 1건). 실제 로그아웃 흐름은 사용자 조작 필요.
- 사용자 승인(11-26 09:5x, Commander 경유 "진행해주세요" — 11-23 보고의 추천안 2건): (1) L-2 서재 사이드바 로그아웃에 진행률 쓰기 대기 — 구현·독립 검증·실제 경로 검증·main 병합 (2) Cloudflare에서 books의 Web Analytics 자동 삽입만 끄기(외부 설정 변경 승인). CSP 허용 확대, cloudflared·uni-auth의 다른 변경, push는 범위 밖.
- L-2(11-26): 일반·독립 검증, worker-3(t15s, L-1 맥락 — 세션 고르기 1행, 이어서), `.worktrees/l-2`. 담당 SidebarLogout·Sidebar·App·settleMutations(공용화가 필요할 때만)·14-oidc. 수용 기준 10개는 handoff `assign/worker-3/L-2.txt`: 결함 재현 먼저, 쓰기 진행 중 명시 선택 없는 POST 없음, 쓰기 없으면 1클릭 그대로, 30초 뒤 안내·'저장 없이 로그아웃'(1440×900·400×860 서랍), 60초 미조작 POST 0건, 대기 중 화면 이동, 키보드, 무회귀, oidc 라운드 + 합성 라운드 각 1회, 범위.
- CF-1(11-26): 일반(외부 설정 변경), 코드 변경 없음(독립 검증 없음), worker-2(t15r, MW-6 CSP·headless 콘솔 측정 맥락 — 연관 중간, 쉬는 빈 세션이 없어 높음으로 침. OPS-1을 한 worker-3은 L-2로 바쁘고 두 작업은 의존이 없어 나란히 돌린다), 기록만 `.worktrees/cf-1`. 수용 기준 7단계는 handoff `assign/worker-2/CF-1.txt`: 변경 전 상태, 공식 문서로 설정 위치·권한 확정, 이 기계의 자격 증명 확인(읽기 요청까지), 접근 없으면 필요한 접근을 [차단]으로 보고, books 호스트만 끄는 가장 작은 변경 한 번, 변경 뒤 공개 HTML·콘솔·CSP·다른 호스트 확인, 기록 한 파일.
- L-2 병합 뒤 운영 반영(OPS-2, 가칭): Commander의 두 번째 메시지(11-26 09:52)는 "L-2도 검증·병합 후 OPS-1과 같은 절차로 운영 반영까지, 다시 승인을 묻지 말 것"이라고 했다. Commander 화면에서 본 사용자 입력은 "진행해주세요" 한 줄이고, 그 앞 Commander 요약("서재 로그아웃의 저장 대기 추가와 Cloudflare 분석 스크립트 자동 삽입 끄기 … 둘 다 적용을 추천")에 재시작이 없었다. intent.md의 "서버 재시작은 사용자만"과 11-23 승인의 "이 운영 반영에 한해" 때문에, 재시작 단계만 사용자 확인을 Commander에 요청했다. 답이 오기 전까지 L-2 구현·검증·병합과 CF-1은 그대로 진행한다.
- OPS-2 정리(11-26 09:57, Commander): 재시작을 따로 말한 사용자 문장은 없다. 다만 11-23의 "이 운영 반영에 한해"와 첫 전달문의 추가 배포 제한은 사용자 원문이 아니라 Commander가 붙인 것이고 철회됐다. Commander가 사용자 연속 지시(11-23 "운영반영해줘요", 11-26 "진행해주세요")의 후속 실행으로 판단해 L-2 검증·병합 뒤 OPS-1과 같은 대상·절차로 운영 반영까지 진행하라고 했다. 이에 따라 L-2 [병합완료] 뒤 OPS-2를 배정한다. 범위는 대상 재확인, scripts/build.sh, scripts/start.sh --restart 1회, revision·공개 응답·로그 확인이고 그 밖의 운영 변경·push는 아니다.
- L-2 결과(11-26 13:14): 병합 main 0043f25. 독립 검증 1회째 ISSUES(재스캔 등 다른 mutation도 기다림) → queries.ts를 담당에 넣어 다시 배정(기준 11·12), 2회째 ISSUES(쓰기가 없어도 저장 중… 표시) → 3회째 PASS. 최종 SHA에서 oidc 25 통과, 합성 289 통과.
- OPS-2(11-26 13:2x): worker-3(L-2·OPS-1 맥락, 이어서), 일반, 코드 변경 없음, 기록만 `.worktrees/ops-2`. 수용 기준 6단계는 handoff `assign/worker-3/OPS-2.txt`. OPS-1과 다른 점: 되돌릴 바이너리를 /proc/<pid>/exe에서 뜸(디스크 dist/shelf가 11-26 09:56에 사용자 빌드로 바뀌어 있음), L-2 반영의 직접 근거로 공개 SPA 자산의 전·후 표지를 봄.
- OPS-2 결과(11-26 13:44): 운영 재시작 끝(cc2288f, pid 1015802), 기록 병합 main 2fc896d(전체 검사 PASS). 남은 것: CF-1 사용자 대시보드 조작, 사용자 실계정 확인.

## 시작 계약 (E-74 계정 기능, 2026-11-09)

요청(사용자, Commander t1h 경유 01:4x): "계정기능 진행. Commander가 제시한 uni-auth 추천안(Q1~Q12 추천)과 프로젝트 경계 변경을 승인으로 받아 판정·계약·intent를 확정하고 구현·독립 검증·병합까지 자율 진행. uni-auth 클라이언트 등록도 포함하되 환경·설정값이 불명확하면 안전하게 확인하고, 불가역·범위 초과는 결정 요청. 다른 3차 기능 승인으로 추정 금지."
근거 초안: docs/progress/2026-11-08T23-31-21+0900--e74-uni-auth-contract-draft.md (Q1~Q12 추천안 = 승인안).

- 완료 조건:
  1. E-74가 docs/decisions.md에 BINDING으로, A-20이 arch·impl-plan §0.3에, prd NFR-SEC-002·NFR-OPS-002와 intent.md(핵심 가치 5, 경계, 3차 다섯→넷)가 개정되고 `make lint`(contractcheck) PASS.
  2. `auth.mode: oidc`가 구현된다: 가짜 OIDC 공급자 테스트로 PKCE·state·nonce·login CSRF·토큰 검증 8항(EdDSA·kid·iss·aud·시각·tid·nonce·sub 일치)·allowed_subs 403 not_allowed·admin_only·reauth_required·cross_origin·로컬/통합 로그아웃·허용 목록 제거 시 차단·return 오픈 리다이렉트 방지가 통과하고, password·무인증 모드 기존 테스트가 그대로 통과.
  3. user.db v4 사용자별 분리: 사용자 A의 진행률·권별 설정·설정·보기 상태가 B에게 보이지 않고, 표지·시리즈 방향은 공유, legacy_owner_sub 1회 이관과 역복사 명령(Q12), 내보내기·가져오기 본인 범위가 테스트로 통과.
  (Q9 변경: 사용자 01:5x 승인으로 공개 터널 library.betterax.net)
  4. SPA: 401 → top-level 재인가, 로그아웃 버튼 2종과 uni-auth UI 계약 문구, 403 reason 안내가 동작하고 합성 e2e(가짜 공급자)가 통과.
  5. 최종 main에서 `make lint && make test && make web-gates`와 `make e2e-synthetic` PASS, 크기 예산 안, 독립 검증 PASS 뒤 병합.
  6. uni-auth 클라이언트 등록(사용자 승인, 운영 주소 https://library.betterax.net)과 Cloudflare 터널 ingress: 등록은 바로, 터널 공개는 oidc 서버의 인증·접근 제한·우회 경로 검증 뒤. 실제 로그인 1회 확인. 기존 서비스 설정 보존.
- 허용 범위: zip-viewer 코드·테스트·docs(intent 포함, 위 승인 범위), 새 Go 의존성 없이 표준 라이브러리. uni-auth는 읽기·GET만, 클라이언트 등록 1건만 사용자 URL 확정 뒤. 금지: push, :9909 재시작·쓰기, 다른 3차 기능, 크기 예산 상향, uni-auth 설정 변경·로그인 시도(등록 전).
- 탈출 조건: 계약이 승인안 밖의 결정을 요구할 때, 크기 예산 초과, 재배정 2번+재계획 실패, uni-auth 쓰기가 등록 1건을 넘을 때.

## 시작 계약 6 (scripts 최상위 정리, 2026-11-10)

요청(사용자, Commander t1h 경유 01:1x): "scripts/start.sh·stop.sh·build.sh 외 기존 scripts 바로 아래 스크립트들은 혼동되지 않게 주제별 하위 폴더로 이동. 기존 하위 폴더와 책임을 조사해 자연스럽게 분류하고 Makefile·CI·테스트·하네스 설정·문서 등 모든 실행 참조를 함께 갱신, 호환성과 실제 주요 검사 명령을 검증. 작업 중 사용자 변경을 보존하고 필요한 최소 변경."
읽기 확인(01:1x): 최상위 파일 check-gates.sh·check-readonly.sh·e2e.sh·e2e-config.sh·e2e-oidc.sh·e2e-assert.py·e2e-assert-rescan-test.py·quick-check.sh·media-root(실 미디어 경로 데이터 파일, Makefile:376-377이 읽음). 하위 폴더 contractcheck·deploy/library·fakeoidc·mkfixture·mkfonts·pixelbaseline·precompress·usage. 참조: Makefile, .agents/harness.env:46(HERDR_CHECK_FILE_CMD → scripts/quick-check.sh), AGENTS.md 프로젝트 규칙, README, docs(decisions·arch·impl-plan·HANDOFF·ui-shots), integration/·internal/ 테스트·코드, test/shelf.e2e.yaml.tmpl, web/e2e, .gitignore. CI 디렉터리(.github/workflows) 없음.

- 완료 조건:
  1. scripts/ 바로 아래에는 start.sh·stop.sh·build.sh(U-R5)와 하위 폴더만 남는다. 나머지는 기존 하위 폴더 책임과 맞는 주제별 폴더로 git mv(이력 보존). 분류 근거를 진행 기록에 적는다.
  2. 실행 참조가 모두 새 경로를 가리킨다: `git grep`으로 옛 경로가 지난 진행 기록(docs/progress 옛 파일)·상태 기록 밖에서 0건. 하네스 설정(.agents/harness.env)은 harness sync 관리 여부를 확인하고, 프로젝트 소유면 갱신, sync가 덮어쓰는 파일이면 [차단]으로 보고.
  3. 호환성: 옛 경로를 직접 부르는 사용자 습관이 있는 진입점(예: quick-check)은 필요한 최소의 호환 처리 여부를 근거와 함께 정한다(기본: 두지 않음, 남기면 이유).
  4. 실제 주요 검사 명령이 새 경로로 통과: make lint·make test·make web-gates, HERDR_CHECK_FILE_CMD(quick-check) 한 파일, make e2e-synthetic(와 oidc 라운드) — 무거운 명령은 herdr-queue·heavy.lock 아래. 독립 검증 PASS 뒤 병합.
  5. 사용자 변경 보존: 메인 체크아웃의 미커밋·추적 안 된 파일(.backup-harness/ 등)과 scripts/media-root 내용을 바꾸지 않는다.
- 허용 범위: scripts/**(이동), 참조 파일(Makefile·.agents/harness.env·AGENTS.md 프로젝트 규칙 절·README·docs 현재 문서·테스트·코드의 경로 문자열·.gitignore), docs/progress 새 기록. 금지: 스크립트 동작 변경(경로 외), AGENTS.md harness 표시 사이, push, 운영 서버 조작.
- 탈출 조건: 하네스가 덮어쓰는 파일을 바꿔야 할 때, 이동이 동작을 바꿀 때 → [차단].
사용자 추가 지시(01:2x, 앞 요청과 통합): "scripts에 도구 성격의 프로그램과 스크립트가 혼재 → 도구 성격의 프로그램은 저장소 최상위 tools/ 아래로. scripts에는 실행·운영·자동화 스크립트를 주제별 하위 폴더로, scripts/start.sh·stop.sh·build.sh만 최상위 진입점. 파일별 역할을 실제 확인해 분류, imports·Makefile·CI·테스트·하네스·문서 참조 함께 갱신, 주요 사용 경로 실행 검증."
→ 완료 조건 1을 바꾼다: 도구 성격 프로그램(후보: Go 프로그램 contractcheck·fakeoidc·mkfixture·pixelbaseline·precompress, mkfonts·usage 등 — 실제 역할을 읽어 정한다)은 tools/<이름>/로, 실행·운영·자동화 스크립트는 scripts/<주제>/로 git mv. scripts/ 바로 아래는 start.sh·stop.sh·build.sh와 하위 폴더만. 완료 조건 2에 Go import 경로·`go run`/`go build` 대상·go vet/staticcheck 패키지 목록·contractcheck 등 도구의 경로 상수를 더한다. 완료 조건 4에 이동한 각 도구의 주요 사용 경로(예: make fixture·precompress·pixel baseline·usage 보고·fakeoidc를 쓰는 e2e-synthetic-oidc) 실행 검증을 더한다.
- 묶음 U-R6: U-R5와 같은 파일(Makefile, scripts/ 최상위)을 바꾸므로 의존 → worker-3에 U-R5 병합 뒤 이어서.

## 시작 계약 5 (books 대화형 설치·운영 마법사, 2026-11-10)

사용자 구체화(Commander 경유 00:4x, 아래 마법사 지시에 우선): "그냥 scripts/start.sh 하면 zip-viewer가 잘 동작하게. 운영 진입점을 정확히 scripts/start.sh로, 첫 실행 시 books/uni-auth 설정과 Cloudflare 연결을 대화형으로 안내·처리, 이후 실행은 간단히. 불필요한 단계 제거, 데이터 보존·인증 검사·sudo 표준 프롬프트·기존 서버 종료 동의 유지. 기존 구현 재사용, 실행·재실행·실패 경로 검증." → 완료 조건 1의 "한 명령"은 scripts/start.sh, 이후 실행은 질문 없이 점검·기동·상태 요약, 완료 조건 6에 이후 실행·이미 실행 중·비대화형 첫 실행 거부를 더한다.
사용자 추가 요구(00:5x): 종료 진입점 scripts/stop.sh — start.sh가 관리하는 zip-viewer만 안전하게 중지(books.sh stop의 소유권 검사 재사용), uni-auth·cloudflared·다른 프로세스는 중지하지 않음, 검증·사용법 포함 → 완료 조건 7.
사용자 추가 요구 2(01:0x): 빌드 진입점 scripts/build.sh — 기존 make build 재사용 최소 래퍼, start·stop과 같은 사용법, 성공·실패 경로 검증(실패 시 기존 dist/shelf 유지), 서버를 멈추거나 재시작하지 않음 → 완료 조건 8.

요청(사용자, Commander t1h 경유 00:4x): "현재 운영 적용 절차가 너무 번거롭다. 한 명령으로 설정 생성, 안전 점검, 기존 서버 처리 안내, 서버 시작, Cloudflare 적용, 첫 로그인 후 sub 입력과 설정 반영·재시작까지 안내하는 대화형 설치/운영 마법사. 사용자가 명시적으로 실행하는 흐름에서만 변경, 관리자 비밀번호는 표준 sudo 프롬프트, 기존 설정·데이터 백업, 인증 없는 공개 방지, 실패 시 복구 유지. 기존 서버 자동 종료는 대상 확인과 명시적 대화형 동의, 프로젝트 서버 재시작은 사용자가 스크립트를 직접 실행할 때만. 검증·문서화, 보기 패널 유지."
시작 계약 4(books.sh, main 0bd88f7)를 바탕으로 한다. 계약 4의 "설정 파일을 쓰지 않는다"는 이 요청으로 마법사 안 sub 반영 단계에 한해 바뀐다(대화형 동의·백업·검증 조건).

- 완료 조건:
  1. 한 명령(books.sh의 하위 명령 또는 같은 디렉터리의 진입점)이 TTY 대화형으로 설정 생성(없을 때만) → 안전 점검 → 기존 서버 처리 → 기동 → ingress 적용 → cloudflared 재시작 → 첫 로그인 안내 → sub 입력·설정 반영 → 재시작 → 상태 요약까지 이어 간다. 각 단계 전에 할 일과 영향을 보여 주고 동의를 받으며, 이미 끝난 단계는 감지해 건너뛰고 중간에 멈춘 뒤 다시 실행하면 이어 간다.
  2. 인증 없는 공개 방지·실패 복구는 계약 4의 관문을 그대로 쓴다(oidc·루프백·books 등록값·바이너리 설정 검사, 로컬 verify FAIL 0일 때만 ingress, 공개 verify FAIL이면 롤백). 마법사가 관문을 우회하는 경로가 없다.
  3. 기존 서버: 같은 data_dir을 쓰거나 대상 포트를 쥔 shelf를 찾아 pid·명령줄·cwd·설정·포트를 보여 주고, 대화형으로 명시 동의(예: 대상 pid를 직접 입력)를 받은 경우에만 TERM한다. 비대화형(파이프·--yes)으로는 끄지 않는다. 끈 뒤 되살리는 명령을 출력한다.
  4. sudo: 스크립트가 비밀번호를 읽거나 저장하지 않고 표준 sudo 프롬프트에 맡긴다. sudo 단계는 따로 동의를 받는다.
  5. 설정·데이터 보존: 기존 설정은 덮어쓰지 않는다. sub 반영은 대화형 동의 뒤에만, 반영 전 설정 백업·변경 내용(diff) 표시, sub 형식 검증, 바이너리 설정 검사 통과 뒤 재시작, 실패하면 설정을 백업으로 되돌리고 기존 인스턴스를 유지(또는 직전 정상 설정으로 복구). 데이터 백업은 계약 4와 같다. allow_root_editing 등 공개 전에 정할 값은 마법사가 현재 값과 영향을 보여 주고 사용자가 고르게 한다.
  6. 자동 테스트가 의사 터미널(pty)로 대화 흐름 전체·중단 후 재실행·동의 거부·비대화형 거부·기존 서버 종료 동의/거부·sub 반영 실패 복구를 임시 포트·설정·data_dir·가짜 sudo/systemctl/cloudflared로 실행한다. 운영 경로 비접촉. 사용법은 새 런북과 --help. make lint·make test PASS, 독립 검증 PASS 뒤 병합.
- 허용 범위: scripts/deploy/library/**, 테스트, docs/progress 새 런북. 읽기 전용 check·status를 현재 환경에 실행 허용. 금지: 운영 경로에서 마법사·start·stop·restart·tunnel 실행, :9909·:9910 조작, sudo·/etc·systemctl, shelf.yaml·shelf.books.yaml 생성·수정, uni-auth·DNS 쓰기, push.
- 탈출 조건: shelf 바이너리 변경이 필요할 때, 사용자 환경 쓰기 없이 검증할 수 없을 때 → [차단].
- 묶음 U-R5: worker-3(U-R4 맥락, 같은 파일).

## 시작 계약 4 (books 운영 실행 스크립트, 2026-11-09)

요청(사용자, Commander t1h 경유 21:4x): "상용 실행 스크립트. books.betterax.net + uni-auth 운영을 기존 수동 절차(§5 A~F)보다 쉽게 시작·재시작·상태 확인하도록 실행 스크립트와 사용법을 구현·검증. 기존 데이터 보존, 인증 없는 공개 방지, Cloudflare 변경과 sudo·기존 서비스 영향은 명시적 단계로, 실패 시 안전한 중단과 복구. 사용자 설정값은 검증하고 임의로 덮어쓰지 않는다. 운영 서버 재시작은 사용자가 직접, 현재 실행 환경은 건드리지 않는다. 독립 검증·보이는 패널 유지."
읽기 확인(21:4x): :9909·:9910 listen 없음, dist/shelf 프로세스 없음, shelf.books.yaml 없음(shelf.yaml만), uni-auth 127.0.0.1:8443 listen.

- 완료 조건:
  1. 한 진입점 스크립트(scripts/deploy/library/ 아래)가 check·status·start·stop·restart·tunnel(적용·재시작)·rollback·verify를 제공하고 `--help`에 각 단계의 영향(sudo 여부, 끊기는 기존 서비스)을 적는다. 기존 preflight·tunnel-apply·tunnel-rollback·verify-public을 재사용한다.
  2. 인증 없는 공개 방지: auth.mode≠oidc, listen이 루프백이 아님, issuer·client_id·audience·redirect가 books 값과 다름 중 하나면 start·restart·tunnel이 아무것도 바꾸지 않고 0이 아닌 코드로 멈춘다. tunnel은 로컬 verify-public FAIL 0일 때만 진행한다.
  3. 데이터·설정 보존: 스크립트는 사용자 설정 파일을 쓰지 않는다(초기 생성은 파일이 없을 때만, 있으면 거부). start 전 data_dir 백업, 백업·데이터 삭제 없음. 같은 data_dir을 쓰는 다른 shelf(:9909 등)가 돌면 start 거부.
  4. 실패 시 안전 중단·복구: 기동 뒤 헬스·로컬 verify FAIL이면 새 인스턴스를 멈추고 복구 명령을 출력, 공개 verify FAIL이면 ingress 백업으로 되돌린다. stop은 pidfile·포트·명령줄이 모두 맞는 프로세스만 끈다. 변경 단계는 확인(대화형 또는 명시 플래그)이 필요하고 sudo 단계는 따로 확인한다. --dry-run은 아무것도 바꾸지 않는다.
  5. 자동 테스트가 임시 포트·임시 설정·임시 data_dir·가짜 cloudflared/systemctl/sudo로 위 2~4를 실행해 보이고, :9909·:9910·/etc·실제 cloudflared·uni-auth를 건드리지 않는다. 사용법은 새 런북(docs/progress)과 --help. make lint PASS, 독립 검증 PASS 뒤 병합.
- 허용 범위: scripts/deploy/library/**, 테스트, docs/progress 새 런북. 읽기 전용 status·check를 현재 환경에 실행하는 것은 허용. 금지: 실제 start·stop·restart·tunnel 실행, :9909·:9910 조작, sudo·/etc·systemctl, shelf.yaml·shelf.books.yaml 생성·수정, uni-auth·DNS 쓰기, push.
- 탈출 조건: 안전 조건을 지키려면 shelf 바이너리 변경이 필요할 때, 사용자 환경 쓰기 없이 검증할 수 없을 때 → [차단].
- 묶음 U-R4: worker-3(U-R3a·b 맥락, 같은 파일). U-R3c와 독립(사용자 적용은 이 스크립트로 해도 되고 §5로 해도 된다).

## 시작 계약 3 (운영 주소 books.betterax.net, 2026-11-09)

요청(사용자, Commander t1h 경유 17:3x): "운영 주소 library.betterax.net을 https://books.betterax.net으로 변경, Cloudflare 터널링은 Cloudflare CLI로. uni-auth 등록의 redirect·audience와 프로젝트 설정·런북도 새 주소로 일관되게. CLI 권한과 기존 터널을 확인해 인증된 서비스만 안전하게 공개·검증. 기존 서비스 보호, 운영 서버 재시작은 프로젝트 사용자만. Cloudflare CLI DNS/터널 변경 승인. root·사용자 재시작이 필요하면 정확한 명령과 결과를 보고. 작업·독립 검증·보기 패널 유지."
E-74 완료 조건 6을 대체한다(주소만 바뀜, 나머지 조건 그대로).

- 완료 조건:
  1. 저장소에서 운영 주소 값이 books.betterax.net으로 일관된다: scripts/deploy/library/*·예시 설정·런북·방향 문서(decisions.md E-74, arch-backend.md)의 현재 값. 지난 진행 기록(docs/progress 옛 파일)은 고치지 않고 새 기록이 대체를 밝힌다. `git grep library.betterax`가 지난 기록·상태 기록 밖에서 0건, make lint PASS, 독립 검증 PASS 뒤 병합.
  2. uni-auth 클라이언트 zip-viewer의 redirect_uris·post_logout_redirect_uris·audience가 https://books.betterax.net 기준으로 갱신되고(게이트웨이 관리 API, Hydra 직접 쓰기 금지), GET·Hydra 투영 대조가 일치한다. 다른 클라이언트는 무변경.
  3. books.betterax.net DNS가 기존 터널(gift4me-tunnel)로 연결되고(cloudflared CLI), 기존 레코드·호스트(auth·ohmyassets 등)는 무변경임을 전후 대조로 보인다. ingress 규칙이 생기기 전까지 catch-all 404로 아무것도 노출되지 않는다.
  4. ingress 적용·cloudflared 재시작·:9909 중지·9910 oidc 인스턴스 기동은 사용자 실행: 백업·검증·복구를 포함한 정확한 명령과 기대 출력을 보고한다. 사용자 적용 뒤 공개 검증: 비인증 요청은 모든 데이터 경로에서 401/로그인, 허용 목록 밖 403, 평문 우회 경로 없음, 실제 로그인 1회 성공 — 독립 검증 PASS.
- 허용 범위: zip-viewer 저장소(위 파일), cloudflared CLI의 DNS route(books 1건), uni-auth 게이트웨이 관리 API로 zip-viewer 클라이언트 갱신 1건(운영 가이드 절차로 토큰 획득). 금지: sudo·/etc 쓰기·systemctl·:9909 조작(사용자 몫), 다른 DNS 레코드·다른 클라이언트·uni-auth 설정 변경, 옛 library 레코드 삭제(있으면 보고만), push.
- 탈출 조건: cert.pem이 betterax.net 영역 권한이 없을 때, 관리 API 갱신이 등록 1건 범위를 넘을 때, 기존 서비스에 영향이 생길 때 → [차단].
- 묶음 U-R3: U-R3a 저장소 주소 변경 → U-R3b 운영 준비(CLI 권한·터널 확인, uni-auth 갱신, DNS route, 사용자 명령 준비) → (사용자 적용) → U-R3c 공개 검증. 같은 워커(worker-3)에 순서대로.

## 시작 계약 2 (3차 E-70·E-71·E-72, 2026-11-09)

요청(사용자, Commander t1h 경유 02:5x): "모바일 제스처(E-70), 포맷 확장(E-71), Docker(E-72)를 먼저 진행해도 좋다. 세 기능 착수와 필요한 기존 경계 변경 승인. 계정 기능과 병렬로 계획·구현·검증. 포맷은 실제 사례와 seek 제약을 조사해 범위를 정하고, 수용 기준으로 결정 가능한 선택은 자율 결정. Docker는 로컬 빌드·실행까지, 게시 금지. 다른 3차 기능(E-73·E-75~77)은 승인 아님."
근거 초안: docs/progress/2026-11-08T22-43-17+0900--phase3-decision-drafts.md E-70·E-71·E-72.

- 완료 조건:
  1. E-70·E-71·E-72가 docs/decisions.md에 BINDING, intent.md 경계(:37·:39)와 impl-plan §1.3 OUT 행·prd(E-71이면 §7.2)·arch(필요한 A-n)가 개정되고 `make lint` PASS.
  2. E-70: 뷰어 단면·양면 핀치 줌·확대 중 팬·더블탭 확대/복귀, 확대 중 가로 스와이프는 팬(배율 1에서만 페이지 넘김), 기존 탭 영역·스와이프 규칙(E-28) 회귀 없음 — Playwright 터치 에뮬레이션 테스트 PASS. 실기기 확인은 사용자 몫으로 보고(미확인 표기).
  3. E-71: 실컬렉션 읽기 전용 측정(.7z·RAR 5 수, solid·분할·암호화 비율)과 핵심 가치 3(한 쪽 = 한 번의 seek) 대조로 범위를 정한다. solid·암호화는 거부 유지가 기본. 범위 안 포맷은 픽스처·오라클 테스트로 열리고, 범위 밖은 이유를 밝힌 unsupported. 새 의존성·예산 상향이 필요하면 그 부분만 [차단].
  4. E-72: Dockerfile·.dockerignore·make docker(로컬 빌드), 컨테이너 기동 스모크(헬스, 설정 경로, 미디어 :ro 문서화), oidc 모드용 CA 인증서 포함. 게시 없음.
  5. 각 코드 묶음 독립 검증 PASS 뒤 병합, 최종 main 전체 검사 PASS, 크기 예산 안.
- 허용 범위: web/src(E-70), internal/archive·scan·index kind(E-71), Dockerfile·Makefile·README·docs(E-72). 금지: 레지스트리 게시, push, :9909 조작, 다른 3차 기능, 새 런타임 의존성·예산 상향(승인 필요).
- 탈출 조건: 범위 결정이 수용 기준으로 정해지지 않을 때(E-71 7z 의존성 등), 크기 예산 초과.
- 묶음: P-D(판정 문서 E-70·71·72, 문서만) → P-70(SPA 제스처) · P-71(측정 → 구현) · P-72(Docker). P-70은 U-D(SPA 인증)와 web/src를 공유하므로 파일 겹침을 배정 때 나눈다. P-72는 E-74 oidc와 무관하게 진행하되 CA 인증서는 넣는다.

## 의존 묶음

- U-A(계약 확정, 첫 묶음): 문서만. worker-2.
- U-BC(백엔드): U-B 인증 코어(internal/auth/oidc·auth.db·핸들러·관문·설정) → U-C user.db v4·저장소 사용자 키·이관·내보내기. U-A 병합 뒤 worker-2.
- U-D(SPA): web/src/features/auth 등. U-A 병합 뒤 worker-1(정리 후), U-BC와 파일 겹침 없음(계약 A-20으로 연결).
- U-E(e2e·마감): 가짜 공급자 합성 e2e, gates, 크기. U-BC·U-D 병합 뒤.
- U-R(uni-auth·터널): U-R1 환경 확인·클라이언트 등록(worker-1, 지금) → U-R2 터널 적용·공개 전 검증(U-BC·U-D 병합 뒤).

## 작업

| 작업 ID | 묶음 | 내용 | 수용 기준 | 의존 | 바꿀 파일·모듈 |
| --- | --- | --- | --- | --- | --- |
| U-A | U-A | E-74·A-20 확정, prd·intent·arch·impl-plan 개정 | 완료 조건 1 | 없음 | docs/decisions.md, intent.md, docs/prd.md, docs/arch-backend.md, docs/impl-plan.md |
| U-B | U-BC | oidc 인증 코어 | 완료 조건 2 | U-A | internal/auth/**, internal/httpapi/(auth·router·loginpage), internal/config |
| U-C | U-BC | user.db v4·사용자별 저장소 | 완료 조건 3 | U-B | internal/userdata/**, internal/repair, internal/httpapi(progress·prefs·settings·export) |
| U-D | U-D | SPA 인증 흐름 | 완료 조건 4(화면) | U-A | web/src/** |
| U-E | U-E | 합성 e2e(가짜 공급자)·gates·크기, make release 측정 크기(MEASURED_*·README) 재측정 | 완료 조건 4(e2e)·5 | U-BC, U-D, P-70, P-71b | web/e2e, scripts/e2e*, scripts/mkfixture, Makefile MEASURED_* |
| U-R1 | U-R | 환경 확인(cloudflared·Hydra admin·:9909 설정), 클라이언트 등록 1건, 터널 적용 계획 | 기록 문서, 등록 GET 대조 | 없음 | docs/progress/ 새 파일 |
| U-R2 | U-R | (배치 기준: oidc 단일 인스턴스 127.0.0.1) 사용자가 실행할 백업·적용·검증·복구 스크립트와 절차 준비 → 사용자 실행 뒤 공개 전 우회 경로 검증, 실제 로그인. sudo·재시작·공개는 사용자 | 비인증 요청이 모든 데이터 경로에서 401/로그인, 허용 목록 밖 403, 실제 로그인 성공 | U-BC, U-D, U-R1 | cloudflared 설정(백업 후) |
| P-D | P-D | E-70·E-71·E-72 판정 확정, intent 경계·impl-plan·prd·arch 개정 | 시작 계약 2 완료 조건 1 | 없음(E-71 범위는 P-71a 측정 뒤 보정) | docs/decisions.md, intent.md, docs/impl-plan.md, docs/prd.md, docs/arch-backend.md, docs/ui-spec.md |
| P-71a | P-71 | 실컬렉션 포맷 측정(읽기 전용)·seek 제약 조사·범위 제안 | 측정 기록 docs/progress | 없음 | docs/progress 새 파일 |
| P-71b | P-71 | E-71 범위 구현 | 완료 조건 3 | P-D, P-71a | internal/archive/**, internal/scan, scripts/mkfixture |
| P-70 | P-70 | 모바일 제스처 | 완료 조건 2 | P-D | web/src/features/viewer/** |
| P-72 | P-72 | Docker 로컬 | 완료 조건 4 | P-D | Dockerfile, .dockerignore, Makefile, README |
| U-R3a | U-R3 | 운영 주소 library → books.betterax.net 저장소 반영 | 시작 계약 3 완료 조건 1 | 없음 | scripts/deploy/library/*, docs/decisions.md, docs/arch-backend.md, 런북(새 진행 기록으로 대체) |
| U-R3b | U-R3 | CLI 권한·터널 확인, uni-auth 클라이언트 갱신, DNS route, 사용자 실행 명령 준비 | 시작 계약 3 완료 조건 2·3·4(명령) | U-R3a | docs/progress 새 파일(외부 상태: uni-auth 클라이언트 1건, DNS 1건) |
| U-R3c | U-R3 | 사용자 적용 뒤 공개 검증·실제 로그인 | 시작 계약 3 완료 조건 4(검증) | U-R3b, 사용자 적용 | docs/progress |
| U-R4 | U-R4 | books 운영 실행 스크립트(check·status·start·stop·restart·tunnel·rollback·verify)·자동 테스트·런북 | 시작 계약 4 완료 조건 1~5 | 없음(U-R3a 스크립트 재사용) | scripts/deploy/library/**, docs/progress 새 런북 |
| U-R5 | U-R5 | books 대화형 설치·운영 마법사(books.sh 위)·pty 자동 테스트·런북 | 시작 계약 5 완료 조건 1~6 | U-R4(병합됨) | scripts/deploy/library/**, docs/progress 새 런북 |
| U-R6 | U-R6 | scripts 정리: 도구 프로그램 → tools/, 실행·운영 스크립트 → scripts/<주제>/, 모든 참조 갱신 | 시작 계약 6 완료 조건 1~5 | U-R5(Makefile·scripts 최상위) | scripts/**, tools/**(새), Makefile, .agents/harness.env, AGENTS.md(프로젝트 규칙), README, docs 현재 문서, 테스트·코드 경로 문자열 |
