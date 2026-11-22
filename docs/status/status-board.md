# 상태판

갱신: 2026-11-23T04:27:06+09:00 (MW-7 [완료] 받아들임, 병합 지시)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| L-1 | L | worker-3(t15s) | 진행: 11-23 01:33 새 [배정](검증 횟수 새로 셈). 사용자 결정 11-23 01:30 A — 단일 버튼 설계 유지, 30초 뒤 지연 안내와 '저장 없이 로그아웃'이 상단바 숨김과 무관하게 보이고 1탭, 버튼 포커스의 Space·Enter가 쪽 넘김으로 새지 않음, '계속 기다리기' 없음. `.worktrees/l-1`(work/l-1 5f91fdc)을 main에 rebase한 뒤 수정. 합성 라운드는 MW-7 병합 뒤 | MW-7 병합(합성 라운드만) | handoff orchestrator-drafts/assign-L-1-2026-11-23.txt, verify/L-1-5f91fdc3eb34-3.md |
| M-C2 | M-C | worker-2(t10s, 교체로 끔) | 병합됨 main 69ff55a(판정 dc58fc9 PASS 3회째, 검사 PASS 69ff55a). 운영 반영은 사용자 요청(11-19 09:05) | 없음 | decisions.tsv 09:05 |
| MW-2 | MW-B | worker-1(t146) | 완료: main 58b9f5f, 판정 45b6fbd와 patch-id 일치, 검사 PASS. 합성 285 통과·감시 픽셀 113장 일치 | MW-1(병합됨) | work-plan 시작 계약 10, [조사 기록](../progress/2026-11-22T02-17-13+0900--modern-web-guidance-audit.md) |
| MW-5 | MW-D | worker-2(t147, 11-22 재부팅으로 끝남) | 병합됨 main 16f4a74(판정 cbb0288과 patch-id 일치, 검사 PASS 2106초, 11-22 14:07 [병합완료]) | 없음 | work-plan 시작 계약 10 MW-D, [근거](../progress/2026-11-22T05-14-24+0900--native-dialog-evidence.md) |
| MW-F | MW-E | worker-1(t146, 11-22 재부팅으로 끝남) | 닫음(실패 확인): main aee5e7d 합성 라운드 2회 모두 끝 코드 2 — Playwright 289 통과·19 건너뜀·0 실패, 픽셀 기준선 step-06-6c-viewer-rtl-spread-mobile-400 한 장이 회차마다 다른 해시. 11-22 16:23 [차단], 재부팅으로 미처리 → MW-7로 이어감 | MW-2, MW-5 | handoff evidence/mw-f-*.log·png |
| MW-7 | MW-E | worker-1(t15h) | 병합 중: [완료] cef818f 받아들임(검사 PASS, 독립 검증 PASS, 합성 라운드 E2E PASSED 289 통과·감시 113/113). 원인은 테스트 결함 — R→L 전환의 smooth 재중앙(약 165ms) 도중에 촬영. 촬영 전 scroll/scrollend 관찰을 넣음(고정 대기 없음). 11-23 04:3x [병합] 지시 | MW-F 결과 | verify/MW-7-cef818fb09c9-1.md, [기록](../progress/2026-11-23T01-56-41+0900--mw7-6c-strip-shot-race.md)(병합 뒤 main에 있음), handoff evidence/mw-7-e2e-synthetic.log |
| MW-6 | MW-C | worker-2(t15r) | 진행: 11-23 01:33 배정(일반, 독립 검증). 사용자 결정 11-23 01:30 A — CSP에 `require-trusted-types-for 'script'` 추가와 arch-backend §8.4 변경 승인. `.worktrees/mw-6`. 합성·oidc 라운드는 MW-7 병합 뒤 | MW-7 병합(합성 라운드만) | handoff orchestrator-drafts/assign-MW-6.txt, [측정 기록](../progress/2026-11-22T05-14-23+0900--trusted-types-report-only-measure.md) |
| U-R3c-login | L | 없음(worker-1 t117은 11-21 재부팅으로 끝남) | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 기록 재확인(읽기 전용) | L-1 병합, 사용자 운영 반영 | 사용자 정보 11-12 |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| MW-7 | 세션 worker-1(t15h)의 [병합완료] | 11-23 04:3x | [병합완료] MW-7 | 11-23 06:00 (예측 1h 이내: 상태판 커밋 위로 올려 병합, 영향 검사 설정이 없어 병합 SHA의 전체 검사 약 25~35분 + 대기열. 1.5배) | hc read t15h와 herdr-queue list로 진행 확인 뒤 연장 |
| MW-6 | 세션 worker-2(t15r)의 [진행](MW-7 병합 대기) 또는 [완료] | 11-23 01:33 | [완료] MW-6(검사 PASS·독립 검증 PASS) | 11-23 09:30 (예측 5h: 구현·헤더 확인 1h, MW-7 병합까지 기다림(MW-7 예측 4h), 합성·oidc 라운드 1.5h, 관문·검증 1.2h — 일부 겹침. 1.5배) | hc read t15r와 herdr-queue list로 진행 확인 뒤 연장 |
| L-1 | 세션 worker-3(t15s)의 [진행](MW-7 병합 대기) 또는 [완료] | 11-23 01:33 | [완료] L-1(검사 PASS·독립 검증 PASS) | 11-23 10:30 (예측 6h: rebase·수정 2h, oidc 라운드 0.5h, MW-7 병합 뒤 합성 라운드 1h, 관문·검증 1.2h, 검증 재회차 여유. 지난 L-1 회차는 회당 약 1h) | hc read t15s와 herdr-queue list로 진행 확인 뒤 연장 |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함), 서재 경유 로그아웃도 진행률 쓰기가 느릴 때(약 0.4초 안에 로그아웃) 마지막 쪽을 잃을 수 있음(L-1 워커 추론, 미확인 — 뷰어 이탈 시 진행 중 PUT 취소), MW-7 뒤 6c mobile-400 해시를 이후 합성 라운드에서 계속 확인(다시 어긋나면 shot() 안에서 스크롤 요소 전체에 정착 기다림 — verify/MW-7-cef818fb09c9-1.md 후속 제안 1), MW-7 진행 기록의 'MW-2·MW-5는 닿지 않음' 표현 좁히기(후속 제안 2).
- 보관한 제안(착수 승인 아님, 사용자 11-22 "다음에 구현"): 이미지 표시 보정 1차 범위 — [기록](../progress/2026-11-22T01-50-13+0900--image-display-correction-proposal.md). 착수하려면 E-77 판정과 브라우저 표시 보정만 허용하는 경계 승인이 먼저다.
- 남의 작업(건드리지 않음): `.worktrees/svc-login-z`(work/svc-login-z 933fc17, 11-22 04:26 생성, "E-80 초안: oidc 자체 로그인 화면…사용자 확정 전")는 이 Orchestrator가 배정한 것이 아니다. 정산의 '남은 worktree 없음'에서 `.worktrees/l-1`과 함께 제외한다.
- 하네스: 11-22 03:22 main에 65fc393(하네스 826661e 동기화, Orchestrator 역할 경계 hook role-guard, herdr-usage --audit)이 들어왔다. 완료 선언 때 `herdr-usage --audit --since <시작 계약 시각>`을 본다.
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다. 11-22 08:39 가용 8.4 GB·스왑 가득, harness.env `HERDR_HEAVY_MIN_MEM_GB=0`이라 대기열 메모리 가드는 꺼져 있다(값은 사용자 설정). 08:38 worker-2의 대기 명령이 Claude Code 메모리 보호로 강제 종료됨.
- 세션: 11-21 17:40 재부팅으로 11-18~19의 세션(t10p·t10q·t117·t10t)은 모두 finished. 11-22 Commander t142, t143 사용량 한도 오류로 종료 후 Orchestrator t14x(codex) 교체. worker-1 t146·worker-2 t147 보존. 사용자 지속 지시(11-22 01:50): 실제 작업은 워커에게, Orchestrator는 계획·배정·검토·상태만.
- 세션(11-23): 11-22 20:16 재부팅으로 t142·t14x·t146·t147이 모두 끝났다. 11-23 01:19 Commander t15f(codex), Orchestrator t15g(claude·fable), 01:23 worker-1 t15h(claude·opus). 사용자 지시(11-23 01:23, Commander 경유): 중단된 기존 작업을 재개하고 기존 승인 범위에서 최종 검증까지 자율 진행. CSP·계약 변경과 L-1 선택지는 이 지시로 정해진 것이 아니다. `:9909`와 `:9910`이 쓰는 바이너리는 건드리지 않는다.
- 운영 서버(11-23 01:25 읽기 전용 확인, 요청 안 함): `:9909` 리스너 없음. `127.0.0.1:9910`에 메인 체크아웃의 `dist/shelf --config shelf.books.yaml`(pid 612604)이 11-23 00:44부터 돈다. 그 바이너리는 vcs.revision aee5e7d·11-22 15:56 빌드(MW-F 합성 라운드가 메인 체크아웃에서 다시 빌드한 것으로 보임, 추론). 그래서 빌드·합성 라운드는 worktree에서만 돌린다. 기동·재시작은 사용자만 한다. M-C2 운영 반영 요청(11-19 09:05)의 답은 기록에 없다.
- 환경(11-22 확인): go1.26.10(GOTOOLCHAIN=auto, go.mod 1.25.0), node v24.16.0, pnpm 10.30.2(packageManager 전환), Chrome 157 채널. main d3a0bc7의 전체 검사 기록은 없다(마지막 전체 PASS 69ff55a, 그 뒤 변경은 하네스·상태 파일뿐).
