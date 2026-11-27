# 상태판

갱신: 2026-11-27T14:37:24+09:00 (시작 계약 11: MB-2 병합됨 main f6a3591. MB-3(worker-2)은 독립 검증 1회째 ISSUES 7건을 고쳐 14b1e80에서 재확인 라운드 중 — [완료]를 다시 보내면 검사·독립 검증 2회째. MB-4(화면 표시)는 MB-3 병합 뒤 worker-3. uni-auth 선행 변경 요청서는 Commander 경로 대기. CF-1 사용자 보류. 사용자 실계정 확인 대기)

| 작업 ID | 묶음 | 담당(role·터미널) | 상태 | 의존 | 근거 |
| --- | --- | --- | --- | --- | --- |
| M-C2 | M-C | worker-2(t10s, 교체로 끔) | 병합됨 main 69ff55a(판정 dc58fc9 PASS 3회째, 검사 PASS 69ff55a). 운영 반영은 사용자 요청(11-19 09:05) | 없음 | decisions.tsv 09:05 |
| CF-1 | 운영 환경 | (없음 — worker-2 t15r의 맥락은 남아 있다) | **사용자 보류(11-27 12:46 "다음에 합시다")**. 사용자가 다시 요청할 때까지 대시보드 조작·추가 조사·반복 검증을 하지 않는다. 바꾼 것 없음. 지금 확인된 영향: 콘솔의 CSP 차단 메시지(화면당 1건)와 books의 Web Analytics 수집 불가. 서비스 장애는 확인되지 않았다. 다시 할 때의 경로: betterax.net 도메인 > Rules > Configuration Rules, 조건 Hostname = books.betterax.net, 설정 Disable Real User Monitoring (RUM) — Web Analytics의 Add rule은 Pro 이상 전용 | 사용자 재요청 | handoff evidence/cf-1/(1a~3b, 6-after-1~4), decisions.tsv 11-27 |
| MB-2 | MB-B | worker-3(t15s) | 병합됨 main f6a3591(11-27 14:37, aa27edf에서 ff). 판정 PASS 2회째 f6a3591, 검사 PASS f6a3591. 두 e2e 라운드는 2a97d03에서 통과(oidc 30, 합성 289·건너뜀 19) — 그 뒤 4파일 5줄 차이는 독립 검증이 f6a3591에서 실제 브라우저로 확인, 병합 뒤 f6a3591 oidc 라운드 1회를 [진행] 보고로 받는 중. release 실측 33,734,818 B(2a97d03, 여유 81,758 B) | 없음 | handoff verify/MB-2-f6a35914d632-2.md, evidence/mb-2-*, decisions.tsv 11-27 14:3x |
| MB-3 | MB-C | worker-2(t15r) | 독립 검증 1회째 ISSUES(42ae5e0, 차단 7건 — verify/MB-3-42ae5e08d65f-1.md) → 수정 5667718·14b1e80, 재확인 라운드 중(11-27 14:21). 11-27 13:1x 배정. 일반, 독립 검증, `.worktrees/mb-3`. 서버 쪽: scope 설정화(기본 openid), userinfo, 표시용 프로필 저장(user.db 스키마 불변 — auth.db 쪽), 사진 다운로드·재인코딩·같은 출처 제공, status·members 응답 필드, fakeoidc·oidctest, E-74 개정·새 결정 항목·arch-backend §7. web/·14-oidc·loginpage.go는 건드리지 않음 | 없음(MB-2와 파일 겹침 없음) | handoff assign/worker-2/MB-3.txt(초안 orchestrator-drafts/assign-MB-3-2026-11-27.txt) |
| MB-4 | MB-C | (미배정, worker-3 이어서 예정) | 대기: 회원 목록·본인 행에 이메일·이름·사진·제공자 표시(확인 불가 포함), ui-spec 계정 영역 절, 합성 e2e(수집 켠 구성, 사진 있음·없음·실패, 관리자·일반 회원, 1440×900·400×860) | MB-3 병합(MB-2는 병합됨) | work-plan 시작 계약 11 |
| MB-5 | MB-C | (미배정) | 대기: uni-auth가 정한 제공자 claim을 읽어 저장·표시 | uni-auth의 claim 계약(MB-U R2), MB-3 병합 | handoff requests/uni-auth-profile-claims-2026-11-27.md |
| OPS-4 | MB-D | (미배정) | 대기: user.db·auth.db·설정 백업 → 빌드·재시작 → (uni-auth 등록 scope가 운영에서 확인된 뒤) scope·사진 호스트 설정 활성화 → 실제 응답 확인. 사용자 승인 11-27 12:38 | MB-4 병합(또는 MB-2·MB-3만 먼저), MB-U R1 | work-plan 시작 계약 11 MB-D |

## 대기

| 작업 ID | 기다리는 것 | 시작 | 풀릴 조건 | 만료 | 만료 시 |
| --- | --- | --- | --- | --- | --- |
| MB-U | uni-auth 선행 변경(R1 books 등록 scope email·profile, R2 제공자 claim, R3 사실 확인) — uni-auth Commander t15j 쪽 작업, 전달은 Commander t15f 경유 | 11-27 12:5x | uni-auth 쪽 답·완료 알림 | 없음. 결정 없이 할 수 있는 일: MB-2·MB-3 구현(제공자 claim 없이도 동작) | R1이 운영에서 확인되기 전에는 운영 scope를 넓히지 않는다 |
| (미배정) | 사용자 조작: 실제 계정으로 로그인 → 뷰어 → 로그아웃 → 다시 로그인 | 11-23 20:52 | 사용자가 했다고 알림 | 없음(사용자 조작) | 운영 로그·auth.db 읽기 전용 확인을 경량으로 배정 |

## 미확정 사항

- 사용자 결정 대기: 3차 E-73·E-75~E-77은 승인 아님. 토큰 집계 Codex 단가(11-12 "코덱스를 더 쓸 수 있습니다"는 단가 답 아님, 필요할 때만 묻는다).
- 후속 후보(배정 안 함): tunnel-apply.sh 단독 호출의 grep "이미 있음" 검사, oidc 중간 제거 403 화면에 sub 미표시(middleware.go:276)·빈 allowed_subs 전원 거부 직접 테스트 없음(회원관리 C 스펙에 흡수 검토), scripts/deploy/library/__pycache__/ gitignore, 11c laptop-1024 팔레트 4a·4b 흔들림, salvage 잘린 마지막 엔트리, docs/impl-plan.md:277 RAR 문장, 픽셀 기준 썸네일만, 13-gesture waitForTimeout(400)·양면 경계 영구 테스트, rar4 압축 경로 패닉 방어, Any.pick 8 B 추가 읽기, 응답 헤더 상한 분리, kbd 키 이름 monospace, U-C 실패·재시도 회귀 테스트, 스캔 정리 N+1, fontTools 버전 고정, uni-auth post_logout 투영 결함(사용자에게 보고함), 서재 사이드바 로그아웃은 진행률 쓰기를 기다리지 않아 쓰기가 느릴 때 마지막 쪽을 잃음(독립 검증에서 재현, 68889cd부터, L-1 수용 기준 3 밖 — verify/L-1-11d57f2a8e19-1-1795384460.md 후속 제안 1. 같은 기다림을 붙일지는 사용자 결정으로 올림), SidebarLogout.test의 jsdom requestSubmit 잡음(후속 제안 2), MW-7 뒤 6c mobile-400 해시를 이후 합성 라운드에서 계속 확인(다시 어긋나면 shot() 안에서 스크롤 요소 전체에 정착 기다림 — verify/MW-7-cef818fb09c9-1.md 후속 제안 1), MW-7 진행 기록의 'MW-2·MW-5는 닿지 않음' 표현 좁히기(후속 제안 2), server.base_path 설치에서 {base} 308 리다이렉트와 base 밖 JSON 404에 CSP·nosniff 등 보안 헤더가 붙지 않음(이미 있던 문제, router.go:282-301 — verify/MW-6-88c04550f26e-1.md 후속 제안 1), security_test.go:423 로그인 페이지 CSP 단언이 상수 비교, 뷰어 로그아웃은 전체 mutation을 기다려 재스캔 중이면 늦을 수 있음(L-1 동작, L-2에서는 사이드바만 진행률 키로 좁힘 — verify/L-2-7687b82e2880-1.md).
- 운영(11-26 13:44 OPS-2): `127.0.0.1:9910` pid 1015802, 메인 체크아웃 dist/shelf cc2288f(코드 끝 0043f25 = L-2, 빌드 표시 dirty — 미커밋 harness.env), 11-26 13:18:43 기동. 되돌릴 바이너리 handoff evidence/ops-2/shelf.prev(c64d036), 그 앞 evidence/ops-1/shelf.prev(aee5e7d). 11-26 09:52에 사용자가 자기 터미널에서 scripts/build.sh를 한 번 돌렸다(셸 기록 시각이 빌드 표시와 같음, 재시작은 없었음). 미확인: 로그인 상태 화면의 Trusted Types, 공개 주소에서 받은 자산 본문(세션 필요). 사용자 조작 필요: 실계정으로 뷰어 쪽 넘김 → 라이브러리 → 사이드바 로그아웃 → 다시 로그인 → 마지막 쪽.
- 운영(11-23 20:26 OPS-1): `127.0.0.1:9910` pid 2094928, 메인 체크아웃 dist/shelf c64d036(빌드 표시 dirty — 미커밋 harness.env), 11-23 19:59:45 기동. 되돌릴 바이너리 handoff evidence/ops-1/shelf.prev(aee5e7d). 발견(이미 있던 환경 문제, 사용자 결정): Cloudflare 엣지가 공개 HTML에 Web Analytics 비콘(static.cloudflareinsights.com)을 끼워 넣고 CSP `default-src 'self'`가 막아 콘솔에 CSP 위반 2건 — 앱 소스·로컬 응답에는 없음. 사용자 조작 필요: 실제 로그인 → 뷰어 → 로그아웃 → 다시 로그인. 미확인: 로그인 상태 화면의 Trusted Types 위반 여부(운영).
- 보관한 제안(착수 승인 아님, 사용자 11-22 "다음에 구현"): 이미지 표시 보정 1차 범위 — [기록](../progress/2026-11-22T01-50-13+0900--image-display-correction-proposal.md). 착수하려면 E-77 판정과 브라우저 표시 보정만 허용하는 경계 승인이 먼저다.
- 남의 작업(건드리지 않음): `.worktrees/svc-login-z`(work/svc-login-z 933fc17, 11-22 04:26 생성, "E-80 초안: oidc 자체 로그인 화면…사용자 확정 전")는 이 Orchestrator가 배정한 것이 아니다. 정산의 '남은 worktree 없음'에서 `.worktrees/l-1`과 함께 제외한다.
- 하네스: 11-22 03:22 main에 65fc393(하네스 826661e 동기화, Orchestrator 역할 경계 hook role-guard, herdr-usage --audit)이 들어왔다. 완료 선언 때 `herdr-usage --audit --since <시작 계약 시각>`을 본다.
- 운영 메모: 무거운 검사는 herdr-queue·heavy.lock 아래. 다른 프로젝트 세션이 메모리를 흔든다. 11-22 08:39 가용 8.4 GB·스왑 가득, harness.env `HERDR_HEAVY_MIN_MEM_GB=0`이라 대기열 메모리 가드는 꺼져 있다(값은 사용자 설정). 08:38 worker-2의 대기 명령이 Claude Code 메모리 보호로 강제 종료됨.
- 세션: 11-21 17:40 재부팅으로 11-18~19의 세션(t10p·t10q·t117·t10t)은 모두 finished. 11-22 Commander t142, t143 사용량 한도 오류로 종료 후 Orchestrator t14x(codex) 교체. worker-1 t146·worker-2 t147 보존. 사용자 지속 지시(11-22 01:50): 실제 작업은 워커에게, Orchestrator는 계획·배정·검토·상태만.
- 세션(11-23): 11-22 20:16 재부팅으로 t142·t14x·t146·t147이 모두 끝났다. 11-23 01:19 Commander t15f(codex), Orchestrator t15g(claude·fable), 01:23 worker-1 t15h(claude·opus). 사용자 지시(11-23 01:23, Commander 경유): 중단된 기존 작업을 재개하고 기존 승인 범위에서 최종 검증까지 자율 진행. CSP·계약 변경과 L-1 선택지는 이 지시로 정해진 것이 아니다. `:9909`와 `:9910`이 쓰는 바이너리는 건드리지 않는다.
- 운영 서버(11-23 01:25 읽기 전용 확인, 요청 안 함): `:9909` 리스너 없음. `127.0.0.1:9910`에 메인 체크아웃의 `dist/shelf --config shelf.books.yaml`(pid 612604)이 11-23 00:44부터 돈다. 그 바이너리는 vcs.revision aee5e7d·11-22 15:56 빌드(MW-F 합성 라운드가 메인 체크아웃에서 다시 빌드한 것으로 보임, 추론). 그래서 빌드·합성 라운드는 worktree에서만 돌린다. 기동·재시작은 사용자만 한다. M-C2 운영 반영 요청(11-19 09:05)의 답은 기록에 없다.
- 환경(11-22 확인): go1.26.10(GOTOOLCHAIN=auto, go.mod 1.25.0), node v24.16.0, pnpm 10.30.2(packageManager 전환), Chrome 157 채널. main d3a0bc7의 전체 검사 기록은 없다(마지막 전체 PASS 69ff55a, 그 뒤 변경은 하네스·상태 파일뿐).
