timestamp: 2026-11-22T02:17:13+09:00
topic: modern-web-guidance-audit
type: investigation
status: proposed

# modern-web-guidance 대조 조사 (MW-1)

## 결론

- 개선 후보 4건: 계약 영향 없음 2건(C1 IME Enter, C2 페이지 fetchpriority), 사용자 승인 필요 2건(C3 네이티브 `<dialog>`, C4 Trusted Types CSP).
- 저장소의 `legacy-scan`은 `web/src`에서 0건이다(아래 근거 2). 그 검사는 지침의 약 20%만 본다. 그래서 나머지는 영역별로 직접 대조했다.
- 묶음 제안: 묶음 A = C1(단독), 묶음 B = C2(단독), 묶음 C = C3(Dialog·MobileDrawer·modalLayer가 같은 인터페이스라 한 묶음), 묶음 D = C4(단독). A·B는 서로 독립이라 병렬로 할 수 있다.

## 참조 근거

- 저장소: https://github.com/googlechrome/modern-web-guidance
- clone 커밋: `64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65`, 커밋 날짜 2026-11-16T14:57:49Z("Release v1.0.1"). CLI는 npm `modern-web-guidance@1.0.1` tarball을 임시 폴더에 받아 썼다(clone에는 CLI 스크립트가 없다).
- 읽은 파일(모두 `B` = `https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65`):
  [README][r], [SKILL.md][s], [dialog][g-dlg], [prevent-page-scroll-under-modal-dialog][g-scroll], [platform-controls-dismiss-dialog][g-back], [light-dismiss-a-dialog][g-light], [ime-safe-enter-submit][g-ime], [optimize-image-priority][g-img], [defer-rendering-heavy-content][g-cv], [respect-os-text-scale][g-ts], [visually-stable-font-fallbacks][g-font], [browser-ui-theming][g-theme], [trusted-types][g-tt]. 나머지 가이드는 파일 목록과 제목·지원 범위 줄만 보았다(17개 영역, 아래 미적용 표).

## 지킬 제약

| 제약 | 위치 |
| --- | --- |
| 브라우저 지원: "최신 Chrome, Edge, Safari, Firefox" | `docs/prd.md:219` NFR-CMP-001. 빌드 타깃은 정한 곳이 없다: `web/vite.config.ts:81-115`의 `build`에 `target` 없음(Vite 기본값), `.browserslistrc`·`package.json` browserslist 없음 |
| CSP `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'` | `internal/httpapi/middleware.go:30-31`, 문서 `docs/arch-backend.md:3223` §8.4 |
| HTTP 계약 | `docs/arch-backend.md:1781` §7(규범 계약) |
| 릴리스 크기 예산 33,816,576 B, 64 MiB 미만 조정 기준 E-78 | `Makefile:117`, `docs/decisions.md:4852` |
| 벤더 서체·CDN 금지(외부 런타임 의존 금지) | `docs/prd.md:199-200` NFR-OPS-001/002, `web/index.html` 주석, `web/vite.config.ts` `assetsInlineLimit: 0`(data: 글꼴이 CSP에 막힌 사고) |
| 픽셀 기준선 검사 | `web/e2e/shelf.ts:370`(tools/pixelbaseline 바이트 비교) |
| 데스크톱 주, 태블릿·모바일 부 | `intent.md:12` |

## 개선 후보

| ID | (가) 근거 | (나) 지금 코드와 차이 | (다) 바꿀 내용 | (라) 사용자 차이 | (마) 미지원 브라우저 | (바) 계약 영향 | (사) 확인 방법 | (아) 등급·파일 | (자) 근거 수준 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | [ime-safe-enter-submit][g-ime] "command palettes … receive the same IME-confirming Enter keydown … with isComposing set to true" | `web/src/features/overlays/CommandPalette.tsx:164` `if (e.key === 'Enter')`에 `isComposing` 검사가 없다. 저장소 안의 사용자 Enter 처리는 이것 하나다(`grep -rn "'Enter'" web/src` 1건) | `e.nativeEvent.isComposing \|\| e.keyCode === 229`이면 `preventDefault` 후 return | 서재·뷰어 이동용 팔레트에서 한글(초성 포함) 입력 중 Enter로 조합을 확정할 때 선택 항목이 열리지 않는다. 지금은 조합 중 글자로 걸러진 첫 항목으로 이동할 수 있다 | Safari는 `isComposing`이 늦게 풀리는 문제가 있어 `keyCode === 229`를 함께 본다(지침 Strategy 1). 둘 다 없으면 지금과 같다 | 없음 | `CommandPalette.test.tsx`에 `fireEvent.keyDown(input, {key:'Enter', isComposing:true})` 뒤 `pick`이 불리지 않음을 단언하는 실패 테스트 | 경량, `CommandPalette.tsx`·`CommandPalette.test.tsx` | 코드 위치는 실행 확인(grep 1건), 사용자 영향은 추론 |
| C2 | [optimize-image-priority][g-img] "Always apply fetchpriority=high to the LCP image", "at most 1-2" | `web/src/features/viewer/PageFrame.tsx:142` 현재 페이지 `<img>`에 우선순위가 없고, `web/src/features/viewer/usePrefetch.ts:107` 앞뒤 페이지 선읽기(기본 4장+뒤 1장, ui-spec §FR-VWR-006)가 같은 기본 우선순위로 경쟁한다 | `PageFrame`에 `priority` prop: 펼침 모드의 `shown`(1~2장, `PageStage.tsx:319`)과 세로 모드의 `n === page`(`PageStage.tsx:258`)만 `fetchpriority="high"`; 선읽기 `image.fetchPriority = 'low'` | 페이지를 빨리 넘길 때 화면의 페이지가 선읽기보다 먼저 온다(느린 망·큰 원본에서) | 속성을 무시하고 지금처럼 동작한다. Baseline 2024-10-29(Chrome 103, Firefox 132, Safari 17.2) | 없음 | 단위: 현재 페이지 img의 `fetchpriority` 속성, 선읽기 Image의 `fetchPriority` 단언. 효과: Playwright로 throttle 걸고 page 요청 순서 비교 | 경량, `PageFrame.tsx`·`PageStage.tsx`·`usePrefetch.ts`와 각 테스트 | 마크업 실행 확인: React 18.3.1 `renderToStaticMarkup`에서 `fetchPriority`는 "React does not recognize the prop" 경고, 소문자 `fetchpriority`는 경고 없이 출력 → 소문자로 써야 한다. 체감 효과는 추론(측정 없음) |
| C3 | [dialog][g-dlg] Rule 1 "DON'T add role=dialog, aria-modal, a focus trap, inert toggling or an Esc handler"; [platform-controls-dismiss-dialog][g-back]; [prevent-page-scroll-under-modal-dialog][g-scroll] | `web/src/components/ds/Dialog.tsx:115-128`·`web/src/components/shell/MobileDrawer.tsx:70-76`가 portal `div` + `role="dialog"` + `aria-modal` + 자체 Esc·트랩, `web/src/lib/modalLayer.ts`(284줄)가 형제 노드 `inert` 관리 | `<dialog>` + `showModal()`로 바꾸고 modalLayer의 inert·트랩을 걷어낸다. `.dialog-backdrop`은 `::backdrop`으로, 스크롤 차단은 `overscroll-behavior: contain` | 모바일(부)에서 안드로이드 뒤로 제스처가 다이얼로그·서랍만 닫는다(지금은 키보드 Esc만 다룬다). 데스크톱 동작은 같아야 한다 | `showModal`은 네 브라우저 모두 지원. 뒤로 제스처 닫기·`closedby`는 Safari 미지원 → 지금의 배경 클릭·Esc 경로를 유지. backdrop 스크롤 차단은 Safari 미지원 → 지금과 같다 | 사용자 승인 필요: `docs/ui-spec.md:759` `.dialog-backdrop` 행(구현 형태·blur 적용 위치), 픽셀 기준선 갱신 가능성 | 기존 Dialog·MobileDrawer·Overlays 테스트와 e2e 06-settings 통과 + 새 e2e: 다이얼로그 연 채 `page.goBack()` 시 URL 유지·다이얼로그 닫힘 | 일반, `Dialog.tsx`·`MobileDrawer.tsx`·`modalLayer.ts`·`base.css`·관련 테스트. **겹침**: `MobileDrawer`가 담는 `Sidebar.tsx`를 work/l-1이 바꾼다(같은 서랍 안 인터페이스) | 추론(뒤로 제스처·스크롤 동작을 재현하지 않음) |
| C4 | [trusted-types][g-tt] | CSP(`internal/httpapi/middleware.go:30`)에 `require-trusted-types-for 'script'`가 없다. `web/src`에 `innerHTML`·`dangerouslySetInnerHTML` 사용 0건(grep) | CSP에 `require-trusted-types-for 'script'` 추가 | 화면 차이 없음. DOM XSS 싱크가 생기면 브라우저가 막는다 | 지시어를 무시한다. Baseline 2026-02-24(Chrome 83, Firefox 148, Safari 26) | 사용자 승인 필요: `docs/arch-backend.md:3223` §8.4 CSP 문자열 변경 | `middleware_test.go` 헤더 단언 + e2e 콘솔 가드(CSP 위반을 실패로 잡는 기존 장치)로 합성 라운드 통과 | 일반, `middleware.go`·`middleware_test.go`·`docs/arch-backend.md` | src 0건은 실행 확인(grep), React·의존 라이브러리 내부 싱크 여부는 미확인 |

- work/l-1 변경 파일(`git diff --name-only main...work/l-1`): `internal/httpapi/oidc_test.go`, `tools/fakeoidc/main.go`, `web/e2e/14-oidc.spec.ts`, `web/src/App.tsx`, `web/src/components/shell/Sidebar.tsx`, `web/src/features/auth/SidebarLogout*.tsx`, `web/src/features/viewer/{ViewerChrome.test.tsx,ViewerPage.tsx,ViewerTopBar.tsx,settleMutations*.ts}`, `web/src/features/nameLang.test.tsx`. C1·C2·C4의 파일은 겹치지 않는다(C2는 `ViewerPage.tsx`를 건드리지 않게 `PageStage`에서 정한다). C3만 인접한다.

## 적용하지 않을 항목

| 영역·가이드 | 사유 |
| --- | --- |
| performance/defer-rendering-heavy-content(`content-visibility`), lazy 이미지 | 이미 충족: 서재 격자·목록·썸네일 띠가 가상화(`SeriesGrid.tsx:73`, `SeriesList.tsx:76`, `ThumbnailStrip.tsx:138`), 세로 뷰어도 창 밖은 빈 칸(`PageStage.tsx:41`) |
| performance의 INP·long task·스케줄링·analytics·A/B·스트리밍·next-page 가이드 | 효과를 확인할 수 없음(측정값 없음) 또는 해당 기능 없음(analytics·A/B·SSR 없음) |
| ui-behaviors의 view transitions·스크롤 연동 애니메이션·parallax·drag·swipe | 디자인 변경이라 미승인 범위, 픽셀 기준선을 바꾼다. 감속 모션은 이미 충족(`base.css:277`, `ThumbnailStrip.tsx:134`) |
| ui-behaviors/light-dismiss-a-dialog | 이미 충족: 배경 클릭 닫기(`Dialog.tsx:119-122`). `closedby`는 C3에 포함 |
| ui-components(tabs·menu·toast·carousel·accordion 등) | 해당 컴포넌트를 새로 만들 계획 없음. dialog·drawer는 C3 |
| ui-atoms(sticky header·tooltip·dropdown·scroll indicator 등) | 효과를 확인할 수 없음, 디자인 변경 |
| visual-design/visually-stable-font-fallbacks(`font-size-adjust`) | 계약 변경 필요: 주 글꼴 렌더도 바뀌어 픽셀 기준선·E-46 서체 결정에 닿는다. 효과 미측정. `font-display: swap`은 이미 충족(`fonts.css:54`) |
| visual-design/dark-mode·color·browser-ui-theming·scrollbar | 이미 충족: `color-scheme` 메타(`web/index.html`), `accent-color`(`base.css:67`), `scrollbar-color`(`base.css:149`) |
| visual-design의 나머지(WebGL·3D·cutout·texture·텍스트 장식) | 해당 기능 없음 |
| accessibility/respect-os-text-scale(`<meta name="text-scale">`) | 효과를 확인할 수 없음: Chrome·Edge 146만 지원하고, 본문이 `font-size: 14px` 고정(`base.css:42`, design.md #4 밀도 결정)이라 메타만 넣으면 글자는 그대로이고 rem 간격만 커질 수 있다. 바꾸려면 밀도 결정을 다시 해야 한다 |
| accessibility/accessible-error-announcement | 이미 충족: `role="alert"`(`LoginScreen.tsx:104`, `ProgressPanel.tsx:278`) |
| accessibility/accessible-generated-content | 해당 기능 없음 |
| forms/autofill-sign-in | 이미 충족: `autoComplete="current-password"`(`LoginScreen.tsx:92`). 나머지 forms(주소·결제·OTP·select·slider·switch)는 해당 폼 없음 |
| css(container query·`:has`·intrinsic sizing 등) | 효과를 확인할 수 없음: 배치는 픽셀 기준선으로 고정, 바꿀 결함 없음. `dvh`는 이미 충족(`base.css:1121`) |
| security의 passkey·sign-in·encryption·signature·email | 미승인 기능(인증 방식 변경), 계약 변경 필요(§7.12) |
| security/secure-external-subresources·restrict-outbound-connections | 이미 충족: CSP `default-src 'self'`, 외부 자원 없음 |
| security/sanitize-untrusted-html·validate-origins·local-network-access | 해당 경로 없음(HTML 주입·postMessage·로컬망 요청 없음) |
| html(web components·shadow DOM) | 해당 없음(React 컴포넌트) |
| js(달력·타임스탬프·위치·전역 이벤트) | 해당 기능 없음 |
| pwa(install·origin 이전) | 미승인 기능(설치형 앱은 범위 밖), manifest·service worker가 계약을 늘린다 |
| privacy, built-in-ai, webmcp, wasm | 해당 기능 없음, 미승인 기능 |
| user-experience(form-factor·noise reduction·natural interactions) | 이미 반영된 결정과 겹친다(뷰어 터치 `touchAction` `ViewerPage.tsx:1188`, E-70 제스처). 새 후보 없음 |

## 다음 행동

- Orchestrator: C1·C2를 경량으로 배정할 수 있다. C3·C4는 위 (바) 문서 변경에 대한 사용자 승인 뒤 배정한다. C3는 work/l-1 병합 뒤로 미룬다.

[r]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/README.md
[s]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/SKILL.md
[g-dlg]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/ui-components/dialog.md
[g-scroll]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/ui-behaviors/prevent-page-scroll-under-modal-dialog.md
[g-back]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/ui-behaviors/platform-controls-dismiss-dialog.md
[g-light]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/ui-behaviors/light-dismiss-a-dialog.md
[g-ime]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/forms/ime-safe-enter-submit.md
[g-img]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/performance/optimize-image-priority.md
[g-cv]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/performance/defer-rendering-heavy-content.md
[g-ts]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/accessibility/respect-os-text-scale.md
[g-font]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/visual-design/visually-stable-font-fallbacks.md
[g-theme]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/visual-design/browser-ui-theming.md
[g-tt]: https://github.com/googlechrome/modern-web-guidance/blob/64a6d708f5a43f2cd3fde5d4d7db3905ba1bdf65/skills/modern-web-guidance/guides/security/trusted-types.md
