# 상태판

갱신: 2026-11-19T05:58+09:00 (Orchestrator t10q, 소프트 신호 → [CLEAR 요청])

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| L-1 | L | worker-3(t10t) | 03:50 재배정(접근 변경) 뒤 독립 검증 2회 ISSUES(a092c3a 대화 3건 → 해소, 27ab4ee 전체화면·재선택). 대화 없는 단일 버튼 설계로 교체 구현 끝, 합성 oidc e2e 대기열(11-19 05:56). 이 [배정]의 검증 남은 1회 — 또 ISSUES면 Commander에 올린다 | 없음 | verify/L-1-*.md, assign/worker-3/L-1.txt(원문+보완 1·2) |
| M-C2 | M-C | worker-2(t10s) | 준비 끝 2b24f46(e2e 8/8·lint·release 33,726,626 B·MC-12 v3 보완), L-1 병합 뒤 rebase·관문·독립 검증 | L-1(병합 순서) | 배정 원문 assign-M-C2.md + 재개 상황 |
| U-R3c-login | L | worker-1(교체 뒤) | 예약: L-1 병합·사용자 재빌드·재시작 뒤 운영 로그인 기록 재확인(읽기 전용) | L-1 병합, 사용자 적용 | 사용자 정보 11-12 |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| L-1 관문 | worker-3(t10t) e2e·검사·마지막 독립 검증 | 11-19 05:56 | [완료] 독립 검증 PASS 또는 [차단] | 11-19 08:00 (예측 1.5h: e2e·검사 대기열 + 검증 최대 1h) | hc read t10t |
| M-C2 | worker-2(t10s) 남은 단계 | 11-18 23:40 | [진행] 준비 끝 → L-1 병합 뒤 [완료] 독립 검증 PASS | 11-19 06:40 (예측 3~4h: e2e·문서·lint·release·검증, 근거 없음 넉넉히) | hc read t10s |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함), 서재 경유 로그아웃도 진행률 쓰기가 느릴 때(약 0.4초 안에 로그아웃) 마지막 쪽을 잃을 수 있음(L-1 워커 추론, 미확인 — 뷰어 이탈 시 진행 중 PUT 취소).
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다(MemAvailable ≥ 10 GB 가드).
- 세션: 11-12 02:53 무렵 전 세션 중단(11-14 재부팅). 11-18 새 Commander t10p·Orchestrator t10q·worker-1 t10r·worker-2 t10s·worker-3 t10t.
