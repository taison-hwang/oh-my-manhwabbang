timestamp: 2026-11-28T01:33:38+09:00
topic: fb-1-prompt-none-fallback-tests
type: progress
status: done

# FB-1 prompt=none 폴백(consent_required·interaction_required)을 상시 테스트로 고정

운영은 2026-11-28 00:31부터 scope `openid email profile`로 돈다(OPS-4). uni-auth는 넓힌 scope의 첫 prompt=none 요청에 `consent_required`를 준다(전달받은 실측). books는 만료된(로그아웃하지 않은) 세션 브라우저에만 prompt=none을 붙이고, 콜백의 `login_required`·`consent_required`·`interaction_required`에는 prompt 없는 요청으로 한 번만 폴백한다(E-74 §2.7, `internal/auth/oidc/service.go` Start·Callback). 이 폴백이 깨지면 만료 세션 사용자가 로그인하지 못한다.

지금까지 상시 테스트는 `login_required` 경우(`TestOIDC_expiredSessionAndPromptNone`)뿐이었다. 나머지 둘은 OPS-4의 임시 테스트로만 확인했다. 이번에 `internal/httpapi/oidc_test.go`에 테스트를 더했고, 제품 코드와 테스트 도우미는 바꾸지 않았다(기존 `oidctest.Provider.Deny`·`Authorize`로 충분했다).

표기: **[실행]** 명령과 결과, **[추론]**, **[미확인]**. 원시 출력은 `~/.claude/herdr/handoff/zip-viewer/evidence/fb-1/`에 있다. Go 명령은 모두 Makefile GOENV(`GOPROXY=https://proxy.golang.org,direct GOSUMDB=sum.golang.org GOTOOLCHAIN=auto`, `CGO_ENABLED=0`)로 돌렸다.

## 더한 테스트

모든 테스트는 실제 서버 라우터를 거친다(`newOIDCEnv`의 `env.get` → `/api/auth/oidc/start`·`/api/auth/oidc/callback` 핸들러 → `oidc.Service`). 가짜 uni-auth(`oidctest`)가 만든 오류 콜백 주소를 브라우저 흉내(쿠키 유지)로 요청한다. 만료 세션 준비는 로그인 → 시계 13시간 진행 → `/api/series` 401 `session_expired` → start의 `prompt=none` 확인 순서다(`expiredBrowserStart`).

- `TestOIDC_promptNoneErrorFallsBackOnceToInteractiveLogin`: `consent_required`·`interaction_required`·`login_required` 하위 테스트. 각 하위 테스트가 확인하는 것은 다음과 같다.
  - prompt=none 콜백이 그 오류로 오면 302이고, Location이 가짜 uni-auth `/authorize`다. 그 요청에 `prompt` 인자가 없고, state는 쓴 것과 다르다.
  - 그 응답은 `__Host-shelf_sid`를 새로 내지 않고, `/api/series`는 계속 401 `session_expired`다.
  - `a second error does not fall back again`: 폴백한 요청이 같은 오류로 돌아오면 502이고, Location이 없으며, 본문은 '로그인하지 못했습니다.' 화면이다. 새 세션도 없다.
  - `<오류>/the fallback request signs in`: 폴백한 요청을 가짜 uni-auth가 승인하면 콜백이 302로 `/`에 보내고, `/api/auth/status`가 그 sub로 로그인된 상태다.
- `TestOIDC_promptNoneDoesNotFallBackOnOtherErrorsOrWithoutPromptNone`
  - `access_denied after prompt=none`: 목록 밖 오류는 502이고 Location이 없으며 새 세션도 없다.
  - `consent_required without prompt=none`: 세션 없는 브라우저의 일반 요청(prompt 없음)이 `consent_required`로 오면 폴백하지 않고 502다.

## 기준별 확인

**1 consent_required [실행]** `go test ./internal/httpapi -run 'TestOIDC_promptNoneErrorFallsBackOnceToInteractiveLogin/consent_required' -count=1` → ok, 끝 코드 0(`criterion-1-2.txt`). 아래 7의 패키지 실행에도 들어 있다.

**2 interaction_required [실행]** `…-run 'TestOIDC_promptNoneErrorFallsBackOnceToInteractiveLogin/interaction_required'` → ok, 끝 코드 0.

**3 한 번만 [실행]** 폴백 뒤 같은 오류의 실제 응답은 **502, Location 없음, 로그인 실패 화면**이다. 핸들러 `handleOIDCCallback`의 `OutcomeLoginFailed`에 해당한다. 끝없는 왕복은 없다. 하위 테스트 `…/<오류>/a_second_error_does_not_fall_back_again`이 세 오류 모두에 대해 이를 고정한다.

**4 목록 밖 오류 [실행]** 기존에 고정한 테스트가 없었다(이 변경 전 `git grep access_denied -- '*_test.go'` 결과 없음). 그래서 `TestOIDC_promptNoneDoesNotFallBackOnOtherErrorsOrWithoutPromptNone/access_denied_after_prompt=none`을 더했다.

**5 뮤테이션 [실행]** `service.go:503`의 `fallbackErrors`에서 값을 하나씩 빼고 `go test ./internal/httpapi -run TestOIDC_promptNoneErrorFallsBackOnceToInteractiveLogin -count=1 -v`를 실행했다. 결과는 아래와 같다.

| 변이 | 끝 코드 | 실패한 테스트 | 출력 |
| --- | --- | --- | --- |
| `consent_required` 제거 | 1 | `…/consent_required`(`oidc_test.go:553: consent_required callback = 502, want 302 to a new authorization request`), `…/consent_required/the_fallback_request_signs_in`. 나머지 하위 테스트는 PASS | `mutation-consent_required.txt` |
| `interaction_required` 제거 | 1 | `…/interaction_required`(같은 줄, `interaction_required callback = 502`), `…/interaction_required/the_fallback_request_signs_in`. 나머지 PASS | `mutation-interaction_required.txt` |

편집은 원래 줄로 되돌렸다. `git diff --stat -- internal/auth/oidc/service.go`는 비어 있다. → `mutation-restore.txt`

추가 변이 두 건(배정 밖, 기준 3·4 테스트가 무엇을 지키는지 보려고 돌림, 끝나고 되돌림):
- `e.promptNone &&` 조건 제거: 끝 코드 1이다. `TestOIDC_promptNoneDoesNotFallBackOnOtherErrorsOrWithoutPromptNone/consent_required_without_prompt=none`이 302를 보고 실패했다. → `mutation-promptNone.txt`
- `!e.fellBack &&` 조건 제거: 끝 코드 0으로 **생존**했다. **[추론]** 동등 변이다. 폴백 항목은 `&pending{returnTo: e.returnTo, fellBack: true}`로 만들어지고 `promptNone`이 거짓이라(`service.go:544`), 두 번째 콜백은 `e.promptNone` 조건에서 이미 폴백하지 않는다. `fellBack`은 지금 코드에서 관찰 결과를 바꾸지 않는 이중 방어다. '한 번만'이라는 관찰 동작은 기준 3의 하위 테스트가 고정한다. 폴백 요청이 prompt=none을 다시 달게 되는 변경은 첫 하위 테스트의 'prompt 없음' 단언이 잡는다. → `mutation-fellBack.txt`

**6 범위 [실행]** `git diff --name-only main...HEAD`는 `internal/httpapi/oidc_test.go`와 이 기록 하나다. `_test.go`가 아닌 제품 코드는 없다.

**7 [실행]** `go test ./internal/httpapi ./internal/auth/... ./tools/fakeoidc -count=1` → 끝 코드 0이다(httpapi, auth, auth/oidc, auth/signup ok; oidctest·fakeoidc는 테스트 파일 없음). 기존 `TestOIDC_expiredSessionAndPromptNone`도 그 안에서 PASS했다. → `gotest-criterion7.txt`. 그 밖에 `scripts/check/quick-check.sh internal/httpapi/oidc_test.go` 0, `go vet ./internal/httpapi` 0.

## 미확인

- **[미확인]** 운영의 실제 uni-auth를 거친 prompt=none → consent_required → 폴백 → 로그인 왕복. 이 작업은 가짜 uni-auth로만 확인했다. 운영 왕복에는 만료 세션을 가진 실계정 브라우저가 필요하다(OPS-4 기록의 사용자 조작 필요 항목).
