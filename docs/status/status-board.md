# 상태판

갱신: 2026-11-18T23:40+09:00 (Orchestrator t10q, 11-12 02:53 중단(11-14 재부팅) 뒤 재개 배정)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| F-1 | F | worker-1(t10r) | 재개(최우선): 66ef292(.worktrees/f-1) 근거 재확보 → 관문·독립 검증 재실행(대기열 급함 예약) | 없음 | 11-12 관문 로그 중간 끊김·판정 없음. 배정 원문 assign-F-1.md + 재개 상황 |
| U-R3c | U-R3 | worker-1(t10r) | 대기: 1f01de5 독립 검증 PASS, F-1 병합 뒤 rebase·재보고 | F-1 병합 | verify/U-R3c-1f01de580bb3-1.md, .worktrees/u-r3c |
| L-1 | L | worker-3(t10t) | 재개: 589f6f9(.worktrees/l-1) 수용 기준 근거 재확보·oidc e2e 재실행 → F-1 병합 뒤 rebase·관문 | F-1 병합(관문) | 11-12 관문 끊김·판정 없음. 배정 원문 assign-L-1.md + 재개 상황 |
| M-C2 | M-C | worker-2(t10s) | 재개: 6342147(.worktrees/m-c1) e2e 재실행·문서 확정·lint·release → L-1 병합 뒤 rebase·관문 | L-1(병합 순서), F-1 | 배정 원문 assign-M-C2.md + 재개 상황 |
| H-1 | H | worker-2(t10s) | 대기: 실행 끝, F-1 병합 뒤 main HEAD로 재보고(새 배정 예정) | F-1 병합 | decisions.tsv 11-12 02:32 |
| U-R3c-login | L | 미정 | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 기록 재확인(읽기 전용) | L-1 병합, 사용자 적용 | 사용자 정보 11-12 |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| F-1 | worker-1(t10r) 근거 재확보·관문·독립 검증 | 11-18 23:40 | [완료] 독립 검증 PASS | 11-19 02:40 (예측 1.5h: 근거 30m + 검사 약 23m(지난 1250~1358초) + 독립 검증 최대 1h) | hc read t10r로 진행 확인 |
| U-R3c·H-1·L-1 관문 | F-1 병합 | 11-18 23:40 | F-1 [병합완료] | F-1 대기와 같음 | F-1 확인에 따름 |
| L-1 | worker-3(t10t) 준비(근거·oidc e2e) | 11-18 23:40 | [진행] 준비 끝 | 11-19 02:40 (예측 1~1.5h, e2e 대기열 포함, 근거 없음 넉넉히) | hc read t10t |
| M-C2 | worker-2(t10s) 남은 단계 | 11-18 23:40 | [진행] 준비 끝 → L-1 병합 뒤 [완료] 독립 검증 PASS | 11-19 06:40 (예측 3~4h: e2e·문서·lint·release·검증, 근거 없음 넉넉히) | hc read t10s |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함).
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다(MemAvailable ≥ 10 GB 가드).
- 세션: 11-12 02:53 무렵 전 세션 중단(11-14 재부팅). 11-18 새 Commander t10p·Orchestrator t10q·worker-1 t10r·worker-2 t10s·worker-3 t10t.
