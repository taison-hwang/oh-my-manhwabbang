timestamp: 2026-11-22T05:14:23+09:00
topic: trusted-types-report-only-measure
type: investigation
status: proposed

# Trusted Types CSP 측정 (MW-3, 후보 C4)

## 결론

- **조건부 반영 제안**. Chrome 157에서 합성 라운드 01~13 전체(286 통과)와 oidc 라운드 14(8 통과)에 Trusted Types 위반이 0건이고, 강제 헤더로 돌린 합성 라운드도 286 통과·픽셀 기준선 일치였다. 조건: §8.4 CSP 문자열을 바꾸는 것이라 사용자 승인이 필요하다(MW-1 기록의 C4 (바)).
- 근거 수준: Chrome 경로는 실행 확인(양성 대조 포함). Firefox·Safari, e2e가 지나지 않는 경로는 미확인.

## 방법

- 프로토타입(병합 안 함, 원본 `evidence/mw-3/prototype.diff`): `withObservability`에서 `SHELF_PROTO_TT=report`이면 기존 CSP 그대로 + `Content-Security-Policy-Report-Only: require-trusted-types-for 'script'; report-uri /__csp-report`, `=enforce`이면 기존 CSP 끝에 `; require-trusted-types-for 'script'; report-uri /__csp-report`. `/__csp-report`는 요청 본문을 `SHELF_PROTO_TT_LOG`에 한 줄씩 덧붙인다.
- 수집기 둘: (1) 서버 report-uri — 모든 브라우저 컨텍스트(14-oidc의 별도 컨텍스트 포함)를 받는다. (2) `web/e2e/shelf.ts` consoleGuard에 `securitypolicyviolation` 리스너(addInitScript)와 TT 관련 콘솔 메시지 기록(`TT_CLIENT_LOG`, spec·프로젝트 태그).
- 양성 대조: 임시 spec `00-tt-control.spec.ts`가 `/`를 연 뒤 `page.evaluate`로 `div.innerHTML = '<b>tt-control</b>'`.
- Chrome: Google Chrome 157.0.8103.78 (`channel: 'chrome'`), Playwright 4개 프로젝트(1440·1024·768·400).
- 실행(모두 `.worktrees/mw-3`, 별도 포트·임시 상태):
  - `herdr-queue run --role worker-2 -- env SHELF_PROTO_TT=report SHELF_PROTO_TT_LOG=… TT_CLIENT_LOG=… scripts/e2e/e2e.sh --synthetic --port 8795 --keep`
  - 같은 명령에 `SHELF_PROTO_TT=enforce`
  - `env SHELF_PROTO_TT=report … SHELF_E2E_OIDC_PORT=8796 scripts/e2e/e2e-oidc.sh --keep`
- 원시 출력: `~/.claude/herdr/handoff/zip-viewer/evidence/mw-3/` 의 `run-report.log`, `run-enforce.log`, `run-oidc-report.log`, `{report,enforce}-{server,client}.jsonl`.

## 결과

| 라운드 | Playwright | 서버 보고 | 클라이언트 기록 | 양성 대조 외 위반 |
| --- | --- | --- | --- | --- |
| report-only 합성 | 286 통과, 22 건너뜀 · E2E PASSED · 픽셀 기준선 일치 | 4건 | 8줄(4 프로젝트 × 콘솔+이벤트) | 0 |
| enforce 합성 | 286 통과, 22 건너뜀 · E2E PASSED · 픽셀 기준선 일치 | 4건 | 8줄 | 0 |
| report-only oidc(14) | 8 통과 · E2E PASSED | 0건(파일 없음) | 0줄 | 0 |

- 양성 대조: 4개 프로젝트 모두 잡혔다. report-only는 대입이 그대로 되고(`assigned:<b>tt-control</b>`) 보고 `"script-sample":"Element innerHTML|<b>tt-control</b>"`, `"disposition":"report"`. enforce는 `TypeError: Failed to set the 'innerHTML' property on 'Element': This document requires 'TrustedHTML' assignment.`와 콘솔 error로 막혔다(이 spec만 `expectConsoleError`로 선언).
- spec별 위반 건수(report-only, 테스트 수는 4 프로젝트 합): 01-library 52·02-palette 4·03-series-detail 44·04-viewer 24·05-pdf-and-large 8·06-settings 20·07-responsive 8·08-roots 4·09-viewer-chrome 48·10-stale-progress 4·11-contrast 28·12-cover 32·13-gesture 20 — 모두 0건. 14-oidc 8 — 0건.
- report-only 콘솔 메시지는 `info` 수준이라 기존 consoleGuard(error만 실패)로는 원래 보이지 않는다. 강제 모드에서 위반이 생기면 error + 예외로 바뀌어 consoleGuard가 실패시킨다(대조에서 확인).
- oidc 라운드에는 양성 대조를 넣지 않았다. 헤더가 실렸다는 근거는 같은 소스로 만든 바이너리와 `e2e-oidc.sh:159`가 환경을 그대로 넘긴다는 점(추론)이다.

## 제안 diff (적용하지 않음)

배정에 적힌 `middleware_test.go`는 없다. CSP를 단언하는 테스트는 `internal/httpapi/api_test.go:616`과 `security_test.go:423`이고 둘 다 상수와 비교한다.

```diff
--- a/internal/httpapi/middleware.go
+++ b/internal/httpapi/middleware.go
@@
 	contentSecurityPolicy = "default-src 'self'; img-src 'self' data: blob:; " +
-		"style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'"
+		"style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; " +
+		"require-trusted-types-for 'script'"
--- a/internal/httpapi/api_test.go
+++ b/internal/httpapi/api_test.go
@@ (헤더 단언 블록, :616 뒤)
+			if !strings.Contains(h.Get("Content-Security-Policy"), "require-trusted-types-for 'script'") {
+				t.Errorf("CSP lacks require-trusted-types-for 'script' (arch §8.4)")
+			}
--- a/docs/arch-backend.md
+++ b/docs/arch-backend.md
@@ ### 8.4 Miscellaneous hardening
-* … `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'` (`unsafe-inline` only until …).
+* … `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'` (`unsafe-inline` only until …; Trusted Types: no policy is created, so any DOM XSS sink fed a string throws — measured 0 sinks in the synthetic and oidc rounds, Chrome 157, docs/progress/2026-11-22T05-14-23+0900--trusted-types-report-only-measure.md).
```

`report-uri`는 넣지 않는다(받는 끝점이 없고 §7 계약을 늘린다).

## 한계 (미확인)

- Firefox 148+·Safari 26+에서 실행하지 않았다(e2e는 Chrome 채널만 있다). 지원하지 않는 브라우저는 지시어를 무시한다(지침 [trusted-types][g-tt]의 지원 범위, 추론).
- e2e가 지나지 않는 화면·분기, 실 컬렉션 라운드(`make e2e`), 개발 서버(Vite HMR 런타임 — 배포 바이너리에 없음)는 재지 않았다.
- 앞으로 추가될 의존 라이브러리의 싱크는 이 측정이 다루지 않는다. 강제 시 그런 변경은 e2e consoleGuard가 error로 잡는다(대조에서 확인한 동작).

[g-tt]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/security/trusted-types.md
