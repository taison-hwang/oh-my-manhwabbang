# 상태판

갱신: 2026-11-12T02:31:24+09:00 (Orchestrator t9x, M-C 스펙 승인 → M-C2 구현 배정)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| F-1 | F | worker-1(t9y) | 진행(최우선): main test_start.py SubChange 롤백 테스트 FAIL(기대 3·실제 5) 원인·수정, .worktrees/f-1 | 없음 | 모든 관문 FAIL의 원인. 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-F-1.md |
| U-R3c | U-R3 | worker-1(t9y) | 기록 1f01de5 완성, 관문 FAIL(main 기존 실패) → F-1 병합 뒤 rebase·재보고 | 없음(사용자 적용 끝) | 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-U-R3c.md, worktree .worktrees/u-r3c |
| H-1 | H | worker-2(t9z) | 진행: push·salvage 브랜치·백업 3개 끝(관문 검사 중). 옛 worktree 5개 --force 삭제·prune 끝(worker-2 [답변]) | 없음 | 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-H-1.md |
| L-1 | L | worker-3(t100) | 진행(최우선): 로그아웃 화면·진입점 조사·수정(.worktrees/l-1) | 없음 | 사용자 신고 11-12 "books.betterax.net에 로그아웃화면이 없어요", 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-L-1.md |
| U-R3c-login | L | L-1 담당 또는 worker-1 | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 1회 기록 재확인(읽기 전용). 사용자에게 로그인을 요청하지 않는다 | L-1 병합 | 사용자 정보 11-12: 이미 로그인 상태라 재로그인 불가 |
| M-C2 | M-C | worker-2(t9z) | 진행: E-79 확정 문서 + 회원관리 구현 MC-1~16(.worktrees/m-c1, d200ea1 위). L-1 뒤 rebase·병합 | 스펙 d200ea1, L-1(병합 순서) | 사용자 승인 11-12(Commander 전달, 추천안 A), 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-M-C2.md |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| U-R3c·H-1·L-1 관문 | F-1 병합(main 테스트 FAIL 해소) | 11-12 | [완료] 독립 검증 PASS | 11-12 +4h(예측: 검증 1h + 독립 검증 최대 1h(HERDR_VERIFY_TIMEOUT), 근거 없음 넉넉히) | hc read t9y로 진행 확인 |
| H-1 | worker-2(t9z) 정리 | 11-12 | [완료] | 11-12 +1h(예측 15m) | hc read t9z |
| L-1 | worker-3(t100) 조사·수정·검사·독립 검증 | 11-12 | [완료] 독립 검증 PASS | 11-12 +5h(예측 2~3h: 조사+e2e oidc+독립 검증, 근거 없음) | hc read t100 |
| M-C2 | worker-2(t9z) 구현·검사·독립 검증 | 11-12 | [완료] 독립 검증 PASS | 11-12 +10h(예측 5~6h: 서버·SPA·e2e·크기, 근거 없음 넉넉히) | hc read t9z |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함).
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다(MemAvailable ≥ 10 GB 가드).
- 세션: 11-12 기준 옛 워커 t9n·t9h·t9f는 없다(hc ls). 새 Orchestrator t9x(부모 Commander t9w).
