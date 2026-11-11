# 상태판

갱신: 2026-11-12T02:26:55+09:00 (Orchestrator t9x, main 테스트 FAIL → F-1 최우선)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| F-1 | F | worker-1(t9y) | 진행(최우선): main test_start.py SubChange 롤백 테스트 FAIL(기대 3·실제 5) 원인·수정, .worktrees/f-1 | 없음 | 모든 관문 FAIL의 원인. 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-F-1.md |
| U-R3c | U-R3 | worker-1(t9y) | 기록 1f01de5 완성, 관문 FAIL(main 기존 실패) → F-1 병합 뒤 rebase·재보고 | 없음(사용자 적용 끝) | 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-U-R3c.md, worktree .worktrees/u-r3c |
| H-1 | H | worker-2(t9z) | 진행: push·salvage 브랜치·백업 3개 끝(관문 검사 중). 옛 worktree 5개 --force 삭제·prune 끝(worker-2 [답변]) | 없음 | 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-H-1.md |
| L-1 | L | worker-3(t100) | 진행(최우선): 로그아웃 화면·진입점 조사·수정(.worktrees/l-1) | 없음 | 사용자 신고 11-12 "books.betterax.net에 로그아웃화면이 없어요", 배정 원문 ~/.claude/herdr/handoff/zip-viewer/assign-L-1.md |
| U-R3c-login | L | L-1 담당 또는 worker-1 | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 1회 기록 재확인(읽기 전용). 사용자에게 로그인을 요청하지 않는다 | L-1 병합 | 사용자 정보 11-12: 이미 로그인 상태라 재로그인 불가 |
| M-C1 | M-C | worker-2(t9z) | [완료] d200ea1 가벼운 검사 PASS(스펙 G1~G8·MC-1~16, E-79 제안). 병합은 사용자 승인 뒤(내용이 결정에 따라 바뀜) | 사용자 승인 | 사용자 답 "회원관리 확장 C", 근거 ~/.claude/herdr/handoff/zip-viewer/member-access-report-2026-11-09.md |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| U-R3c·H-1·L-1 관문 | F-1 병합(main 테스트 FAIL 해소) | 11-12 | [완료] 독립 검증 PASS | 11-12 +4h(예측: 검증 1h + 독립 검증 최대 1h(HERDR_VERIFY_TIMEOUT), 근거 없음 넉넉히) | hc read t9y로 진행 확인 |
| H-1 | worker-2(t9z) 정리 | 11-12 | [완료] | 11-12 +1h(예측 15m) | hc read t9z |
| L-1 | worker-3(t100) 조사·수정·검사·독립 검증 | 11-12 | [완료] 독립 검증 PASS | 11-12 +5h(예측 2~3h: 조사+e2e oidc+독립 검증, 근거 없음) | hc read t100 |
| M-C 구현 | 사용자 결정: 회원관리 스펙 G1~G8 승인(A 추천/B 접근 요청 목록/C 수정) | 11-12 | Commander 경유 답 | 만료 없음(사용자 결정) | 결정 없이 할 일: 없음(스펙 완성, 구현은 G 선택에 따라 달라짐) |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함).
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다(MemAvailable ≥ 10 GB 가드).
- 세션: 11-12 기준 옛 워커 t9n·t9h·t9f는 없다(hc ls). 새 Orchestrator t9x(부모 Commander t9w).
