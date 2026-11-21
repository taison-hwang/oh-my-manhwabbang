# 상태판

갱신: 2026-11-22T02:13:30+09:00 (Orchestrator t143, 시작 계약 10 MW-1 배정. L-1 사용자 결정 대기 그대로)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| L-1 | L | 없음(worker-3 t10t는 11-21 재부팅으로 끝남, 결정 오면 새로 띄움) | 차단: 03:50 배정의 독립 검증 3회 소진(5f91fdc ISSUES — 400px에서 상한 뒤 상단바와 함께 포기 버튼 숨음·지연 문구 없음, 포커스된 버튼의 Space가 쪽 넘김). 11-19 06:35 Commander에 결정 요청(추천: 새 [배정]으로 Space 수정+터치 재탭 허용을 수용 기준에 명문화). 5f91fdc는 .worktrees/l-1에 그대로(11-22 확인: 미커밋 0, main보다 7커밋 앞·32커밋 뒤) | M-C2 뒤 rebase | verify/L-1-5f91fdc3eb34-3.md, assign/worker-3/L-1.txt |
| M-C2 | M-C | worker-2(t10s, 교체로 끔) | 병합됨 main 69ff55a(판정 dc58fc9 PASS 3회째, 검사 PASS 69ff55a). 운영 반영은 사용자 요청(11-19 09:05) | 없음 | decisions.tsv 09:05 |
| MW-1 | MW-A | worker-1(t146) | 진행: modern-web-guidance 대조 조사(경량, 문서 한 파일). 11-22 02:15 배정 | 없음 | work-plan 시작 계약 10 |
| U-R3c-login | L | 없음(worker-1 t117은 11-21 재부팅으로 끝남) | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 기록 재확인(읽기 전용) | L-1 병합, 사용자 운영 반영 | 사용자 정보 11-12 |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| MW-1 | 세션 worker-1(t146)의 [완료] | 11-22 02:15 | [완료] MW-1 가벼운 검사 PASS | 11-22 04:15 (예측 1h20m: 외부 저장소 읽기와 SPA 대조, 같은 종류의 지난 기록 없음. 만료는 1.5배) | hc read t146으로 진행 확인 뒤 연장 |
| IMG-1 | 검사: 병합 뒤 전체 검사 df0c1bb(하네스, 대기열에서 ohmystock·uni-auth 뒤) | 11-22 01:53 | herdr-check --status-of 가 PASS | 11-22 04:30 (예측 대기 1h + 검사 23분, 지난 전체 검사 22~24분) | 대기열 확인(herdr-queue list) 뒤 연장. MW 병합의 전체 검사가 덮으면 그 결과로 닫는다 |
| L-1 | 사용자 결정(Commander t142, 요청은 옛 Commander t10p에 11-19 06:35): 지적 처리 방법과 새 검증 회차 | 11-19 06:35 | 사용자 답 | 만료 없음(결정 없이 할 수 있는 일: M-C2 먼저 병합, worker-3은 5f91fdc 보존) | 결정 오면 새 [배정] |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함), 서재 경유 로그아웃도 진행률 쓰기가 느릴 때(약 0.4초 안에 로그아웃) 마지막 쪽을 잃을 수 있음(L-1 워커 추론, 미확인 — 뷰어 이탈 시 진행 중 PUT 취소).
- 보관한 제안(착수 승인 아님, 사용자 11-22 "다음에 구현"): 이미지 표시 보정 1차 범위 — [기록](../progress/2026-11-22T01-50-13+0900--image-display-correction-proposal.md). 착수하려면 E-77 판정과 브라우저 표시 보정만 허용하는 경계 승인이 먼저다.
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다(MemAvailable ≥ 10 GB 가드).
- 세션: 11-21 17:40 재부팅으로 11-18~19의 세션(t10p·t10q·t117·t10t)은 모두 finished. 11-22 01:26 새 Commander t142(codex)·Orchestrator t143(claude·fable), 01:53 worker-1 t146(쉬는 중). 사용자 지속 지시(11-22 01:50): 실제 작업은 워커에게, Orchestrator는 계획·배정·검토·상태만.
- 운영 서버: 11-22 01:28 `:9909` 리스너 없음(재부팅 뒤 꺼진 상태). 기동은 사용자만 한다(`scripts/start.sh`). M-C2 운영 반영 요청(11-19 09:05)의 답은 기록에 없다.
- 환경(11-22 확인): go1.26.10(GOTOOLCHAIN=auto, go.mod 1.25.0), node v24.16.0, pnpm 10.30.2(packageManager 전환), Chrome 157 채널. main d3a0bc7의 전체 검사 기록은 없다(마지막 전체 PASS 69ff55a, 그 뒤 변경은 하네스·상태 파일뿐).
