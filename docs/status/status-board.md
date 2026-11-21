# 상태판

갱신: 2026-11-22T08:39:58+09:00 (Orchestrator t143, MW-2 관문 중 45b6fbd, MW-5 커밋 75d1170 합성 라운드 다시 대기열, C4 사용자 승인 대기. L-1 사용자 결정 대기 그대로)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| L-1 | L | 없음(worker-3 t10t는 11-21 재부팅으로 끝남, 결정 오면 새로 띄움) | 차단: 03:50 배정의 독립 검증 3회 소진(5f91fdc ISSUES — 400px에서 상한 뒤 상단바와 함께 포기 버튼 숨음·지연 문구 없음, 포커스된 버튼의 Space가 쪽 넘김). 11-19 06:35 Commander에 결정 요청(추천: 새 [배정]으로 Space 수정+터치 재탭 허용을 수용 기준에 명문화). 5f91fdc는 .worktrees/l-1에 그대로(11-22 확인: 미커밋 0, main보다 7커밋 앞·32커밋 뒤) | M-C2 뒤 rebase | verify/L-1-5f91fdc3eb34-3.md, assign/worker-3/L-1.txt |
| M-C2 | M-C | worker-2(t10s, 교체로 끔) | 병합됨 main 69ff55a(판정 dc58fc9 PASS 3회째, 검사 PASS 69ff55a). 운영 반영은 사용자 요청(11-19 09:05) | 없음 | decisions.tsv 09:05 |
| MW-2 | MW-B | worker-1(t146) | 진행: C1 조합 중 Enter + C2 fetchpriority(일반, 독립 검증). 11-22 02:24 배정. 08:20 커밋 45b6fbd 검사·독립 검증 중(뒤에서) | MW-1(병합됨) | work-plan 시작 계약 10, [조사 기록](../progress/2026-11-22T02-17-13+0900--modern-web-guidance-audit.md) |
| MW-5 | MW-D | worker-2(t147) | 진행: 경로가 바뀌면 열린 오버레이를 닫는다(일반, 독립 검증). 11-22 05:22 배정. 커밋 75d1170(07:08). 08:38 합성 라운드 대기 명령이 메모리 부족으로 강제 종료돼 [차단], 08:40 다시 대기열에 넣으라고 답함(전달함) | 없음(MW-2와 파일 안 겹침) | work-plan 시작 계약 10 MW-D, [근거](../progress/2026-11-22T05-14-24+0900--native-dialog-evidence.md) |
| MW-6(C4) | MW-C | 없음 | 차단: 사용자 승인 대기 — CSP에 require-trusted-types-for 'script' 추가(arch-backend §8.4 변경). 11-22 05:21 상신(추천 A 승인), 05:20 Commander가 사용자에게 물었고 답 없음 | 사용자 결정 | [측정 기록](../progress/2026-11-22T05-14-23+0900--trusted-types-report-only-measure.md) |
| U-R3c-login | L | 없음(worker-1 t117은 11-21 재부팅으로 끝남) | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 기록 재확인(읽기 전용) | L-1 병합, 사용자 운영 반영 | 사용자 정보 11-12 |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| MW-2 | 세션 worker-1(t146)의 [완료](검사·독립 검증 포함) | 11-22 02:24 | [완료] MW-2 검사 PASS·독립 검증 PASS | 11-22 12:00 (05:25 다시 예측: 수정 후 합성 라운드가 대기열 4번, 그 뒤 관문이 한 바퀴 더. 한 바퀴 실측 2~2.5h. 04:12 [진행]으로 정상 진행 확인) | hc read t146과 herdr-queue list로 진행 확인 뒤 연장 |
| MW-5 | 세션 worker-2(t147)의 [완료](검사·독립 검증 포함) | 11-22 05:22 | [완료] MW-5 검사 PASS·독립 검증 PASS | 11-22 13:30 (예측 5h: 구현 1h, 합성 라운드와 관문이 대기열을 두 바퀴 — 11-22 새벽 실측 한 바퀴 2~2.5h. 만료는 1.5배) | hc read t147과 herdr-queue list로 진행 확인 뒤 연장 |
| MW-6(C4) | 사용자 결정(Commander t142): CSP·arch-backend §8.4 변경 승인 | 11-22 05:21 | 사용자 답 | 만료 없음(결정 없이 할 수 있는 일: MW-2, MW-5, 최종 검증. 끝나면 Commander에 다시 알림) | 승인이면 MW-6 배정, 아니면 미적용으로 닫음 |
| L-1 | 사용자 결정(Commander t142, 요청은 옛 Commander t10p에 11-19 06:35): 지적 처리 방법과 새 검증 회차 | 11-19 06:35 | 사용자 답 | 만료 없음(결정 없이 할 수 있는 일: M-C2 먼저 병합, worker-3은 5f91fdc 보존) | 결정 오면 새 [배정] |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함), 서재 경유 로그아웃도 진행률 쓰기가 느릴 때(약 0.4초 안에 로그아웃) 마지막 쪽을 잃을 수 있음(L-1 워커 추론, 미확인 — 뷰어 이탈 시 진행 중 PUT 취소).
- 보관한 제안(착수 승인 아님, 사용자 11-22 "다음에 구현"): 이미지 표시 보정 1차 범위 — [기록](../progress/2026-11-22T01-50-13+0900--image-display-correction-proposal.md). 착수하려면 E-77 판정과 브라우저 표시 보정만 허용하는 경계 승인이 먼저다.
- 남의 작업(건드리지 않음): `.worktrees/svc-login-z`(work/svc-login-z 933fc17, 11-22 04:26 생성, "E-80 초안: oidc 자체 로그인 화면…사용자 확정 전")는 이 Orchestrator가 배정한 것이 아니다. 정산의 '남은 worktree 없음'에서 `.worktrees/l-1`과 함께 제외한다.
- 하네스: 11-22 03:22 main에 65fc393(하네스 826661e 동기화, Orchestrator 역할 경계 hook role-guard, herdr-usage --audit)이 들어왔다. 완료 선언 때 `herdr-usage --audit --since <시작 계약 시각>`을 본다.
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다. 11-22 08:39 가용 8.4 GB·스왑 가득, harness.env `HERDR_HEAVY_MIN_MEM_GB=0`이라 대기열 메모리 가드는 꺼져 있다(값은 사용자 설정). 08:38 worker-2의 대기 명령이 Claude Code 메모리 보호로 강제 종료됨.
- 세션: 11-21 17:40 재부팅으로 11-18~19의 세션(t10p·t10q·t117·t10t)은 모두 finished. 11-22 01:26 새 Commander t142(codex)·Orchestrator t143(claude·fable), 01:53 worker-1 t146(쉬는 중). 사용자 지속 지시(11-22 01:50): 실제 작업은 워커에게, Orchestrator는 계획·배정·검토·상태만.
- 운영 서버: 11-22 01:28 `:9909` 리스너 없음(재부팅 뒤 꺼진 상태). 기동은 사용자만 한다(`scripts/start.sh`). M-C2 운영 반영 요청(11-19 09:05)의 답은 기록에 없다.
- 환경(11-22 확인): go1.26.10(GOTOOLCHAIN=auto, go.mod 1.25.0), node v24.16.0, pnpm 10.30.2(packageManager 전환), Chrome 157 채널. main d3a0bc7의 전체 검사 기록은 없다(마지막 전체 PASS 69ff55a, 그 뒤 변경은 하네스·상태 파일뿐).
