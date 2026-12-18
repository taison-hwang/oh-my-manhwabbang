# 프로젝트 지침 — zip-viewer

이 프로젝트에만 해당하는 지침이다. 모든 역할이 읽는다. 이 폴더(`.agents/project/`)는 프로젝트의 것이라 `harness sync`가 고치지 않는다.

- 역할 하나에만 해당하는 지침은 같은 폴더의 `commander.md`·`orchestrator.md`·`worker.md`에 쓴다. 독립 검증이 더 볼 항목은 `verifier.md`에 쓴다. 필요할 때만 만든다.
- 하네스 규칙(`AGENTS.md`의 표시 블록, `.agents/skills/`의 하네스 스킬)을 프로젝트에 맞게 바꾸고 싶으면 그 사본을 고치지 않고 여기에 쓴다. 하네스 규칙과 다르면 진행 방식(역할, 세션, 검사·검증 관문, 보고, 커밋)은 하네스 규칙을, 도메인·코드 규약과 검사 명령은 이 지침을 따른다.

## 프로젝트 규칙

- 주업무: 압축 해제 없이 ZIP·RAR·이미지 폴더·PDF 컬렉션을 브라우저에서 읽는 스캔→서재→뷰어 경로. 상세는 docs/service-plan/index.md
- 검사 명령: 전체 `make lint && make test && make web-gates`(web/node_modules가 없으면 먼저 `cd web && pnpm install --frozen-lockfile`). 모든 게이트는 `make gates`(실제 미디어가 없으면 `GATES_E2E=0`). 편집 직후 빠른 검사는 `scripts/check/quick-check.sh <파일>`(gofmt, eslint). 하네스 관문은 `.agents/harness.env`의 `HERDR_CHECK_CMD`·`HERDR_CHECK_FILE_CMD`가 같은 명령을 쓴다
- 실제 동작 확인: 합성 라운드 `make e2e-synthetic`(실 컬렉션은 `make e2e`, 둘 다 임시 서버·상태로 돌고 :9909 사용자 서버는 건드리지 않는다). 증거는 `SHELF_E2E_STATE`(기본 `/tmp/shelf-e2e-<pid>`)의 `server.log`와 `web/playwright-report/`. `docs/e2e-last-run.log`는 2026-07-31 기록이라 최신 증거가 아니다
- 코드 위치 찾기: graft(`graft ask "<작업>" --source`, `graft grep "<문자열>"`, `graft callers 함수이름`)
- 크기 예산 조정: 릴리스 크기 예산(`Makefile` `SIZE_BUDGET`)이 64 MiB(67,108,864 B) 미만으로 남는 조정은 docs/decisions.md E-78 기준(정식 측정 근거, E-78 §5 조정 기록)에 따라 사용자 승인 없이 정하고, 64 MiB 이상은 사용자 승인을 받는다. 조정할 때는 `Makefile`·`docs/impl-plan.md`·`README.md` 세 곳을 한 커밋에서 함께 바꾸고 `internal/buildinfo/release_budget_test.go`를 통과시킨다
- 종료 보고: 시작한 작업이 완료·중지·보류·취소·오류·세션 종료로 끝나면 조용히 끝내지 않는다. 워커는 `herdr-report`로 Orchestrator에, Orchestrator는 그 턴에 Commander에 종료 보고(작업 ID, 실제 종료 상태, 결과나 이유 한 줄, 다음 조치 필요 여부)를 보낸다. 완료가 아닌 상태를 완료로 보고하지 않고 관문을 건너뛰지 않는다. 메시지 전달·프로세스 종료와 작업 성공을 구별하고, 쉬는 세션을 종료로 적지 않는다. 재개할 때는 빠진 종료 보고부터 보낸다(사용자 2026-11-27)
- 연동 프로젝트 연락: 다른 프로젝트 세션에는 연락하지 않는다. 예외로 연동되는 프로젝트(지금은 books↔uni-auth)의 요청·확인·결과 교환은 Commander↔Commander 경로로 주고받는다. 상대 저장소·설정·DB에는 쓰지 않고, 전달한 것과 상대가 실행·완료한 것을 구별해 기록한다(사용자 2026-11-27)
