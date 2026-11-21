# 상태판

갱신: 2026-11-22T05:21:10+09:00 (Orchestrator t143, MW-2 진행, MW-3 관문 중, C4 사용자 승인 요청, MW-5 예약. L-1 사용자 결정 대기 그대로)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| L-1 | L | 없음(worker-3 t10t는 11-21 재부팅으로 끝남, 결정 오면 새로 띄움) | 차단: 03:50 배정의 독립 검증 3회 소진(5f91fdc ISSUES — 400px에서 상한 뒤 상단바와 함께 포기 버튼 숨음·지연 문구 없음, 포커스된 버튼의 Space가 쪽 넘김). 11-19 06:35 Commander에 결정 요청(추천: 새 [배정]으로 Space 수정+터치 재탭 허용을 수용 기준에 명문화). 5f91fdc는 .worktrees/l-1에 그대로(11-22 확인: 미커밋 0, main보다 7커밋 앞·32커밋 뒤) | M-C2 뒤 rebase | verify/L-1-5f91fdc3eb34-3.md, assign/worker-3/L-1.txt |
| M-C2 | M-C | worker-2(t10s, 교체로 끔) | 병합됨 main 69ff55a(판정 dc58fc9 PASS 3회째, 검사 PASS 69ff55a). 운영 반영은 사용자 요청(11-19 09:05) | 없음 | decisions.tsv 09:05 |
| MW-2 | MW-B | worker-1(t146) | 진행: C1 조합 중 Enter + C2 fetchpriority(일반, 독립 검증). 11-22 02:24 배정 | MW-1(병합됨) | work-plan 시작 계약 10, [조사 기록](../progress/2026-11-22T02-17-13+0900--modern-web-guidance-audit.md) |
| MW-3·MW-4 | MW-C | worker-2(t147) | 리뷰: 기록 두 편 커밋 ebe780b(126줄) 내용 검토함. C4 위반 0건·강제 실행 통과, C3 결함 1건 재현. 보고 ID 오기로 전체 검사가 돌아 'MW-3'로 다시 보내게 함(05:21) | MW-1(병합됨) | work/mw-3 ebe780b, evidence/mw-3/ |
| MW-5 | MW-D | worker-2(t147) 예약 | 대기: 경로가 바뀌면 오버레이를 닫는다(일반, 독립 검증). MW-3 [완료]를 받아들인 뒤 배정 | 없음(MW-2와 파일 안 겹침) | work-plan 시작 계약 10 MW-D |
| MW-6(C4) | MW-C | 없음 | 차단: 사용자 승인 대기 — CSP에 require-trusted-types-for 'script' 추가(arch-backend §8.4 변경). 11-22 05:21 측정 결과·diff와 함께 상신(추천 A 승인) | 사용자 결정 | 측정 기록(work/mw-3 ebe780b) |
| U-R3c-login | L | 없음(worker-1 t117은 11-21 재부팅으로 끝남) | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 기록 재확인(읽기 전용) | L-1 병합, 사용자 운영 반영 | 사용자 정보 11-12 |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| MW-2 | 세션 worker-1(t146)의 [완료](검사·독립 검증 포함) | 11-22 02:24 | [완료] MW-2 검사 PASS·독립 검증 PASS | 11-22 06:30 (예측 2h40m: 구현·e2e 1h, 전체 검사 23분과 독립 검증 5~70분이 다른 프로젝트와 같은 대기열. 지난 기록 M-C2 관문 1h38m. 만료는 1.5배) | hc read t146과 herdr-queue list로 진행 확인 뒤 연장 |
| MW-3·MW-4 | 세션 worker-2(t147)의 [완료] | 11-22 02:31 | [완료] MW-3 가벼운 검사 PASS | 11-22 07:00 (예측 3h: 프로토타입 빌드와 합성 라운드 2~3회가 다른 프로젝트와 같은 대기열, 지난 합성 라운드 기록 없음. 만료는 1.5배) | hc read t147과 herdr-queue list로 진행 확인 뒤 연장 |
| MW-6(C4) | 사용자 결정(Commander t142): CSP·arch-backend §8.4 변경 승인 | 11-22 05:21 | 사용자 답 | 만료 없음(결정 없이 할 수 있는 일: MW-2, MW-5, 최종 검증. 끝나면 Commander에 다시 알림) | 승인이면 MW-6 배정, 아니면 미적용으로 닫음 |
| L-1 | 사용자 결정(Commander t142, 요청은 옛 Commander t10p에 11-19 06:35): 지적 처리 방법과 새 검증 회차 | 11-19 06:35 | 사용자 답 | 만료 없음(결정 없이 할 수 있는 일: M-C2 먼저 병합, worker-3은 5f91fdc 보존) | 결정 오면 새 [배정] |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함), 서재 경유 로그아웃도 진행률 쓰기가 느릴 때(약 0.4초 안에 로그아웃) 마지막 쪽을 잃을 수 있음(L-1 워커 추론, 미확인 — 뷰어 이탈 시 진행 중 PUT 취소).
- 보관한 제안(착수 승인 아님, 사용자 11-22 "다음에 구현"): 이미지 표시 보정 1차 범위 — [기록](../progress/2026-11-22T01-50-13+0900--image-display-correction-proposal.md). 착수하려면 E-77 판정과 브라우저 표시 보정만 허용하는 경계 승인이 먼저다.
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다(MemAvailable ≥ 10 GB 가드).
- 세션: 11-21 17:40 재부팅으로 11-18~19의 세션(t10p·t10q·t117·t10t)은 모두 finished. 11-22 01:26 새 Commander t142(codex)·Orchestrator t143(claude·fable), 01:53 worker-1 t146(쉬는 중). 사용자 지속 지시(11-22 01:50): 실제 작업은 워커에게, Orchestrator는 계획·배정·검토·상태만.
- 운영 서버: 11-22 01:28 `:9909` 리스너 없음(재부팅 뒤 꺼진 상태). 기동은 사용자만 한다(`scripts/start.sh`). M-C2 운영 반영 요청(11-19 09:05)의 답은 기록에 없다.
- 환경(11-22 확인): go1.26.10(GOTOOLCHAIN=auto, go.mod 1.25.0), node v24.16.0, pnpm 10.30.2(packageManager 전환), Chrome 157 채널. main d3a0bc7의 전체 검사 기록은 없다(마지막 전체 PASS 69ff55a, 그 뒤 변경은 하네스·상태 파일뿐).
