timestamp: 2026-11-22T05:14:24+09:00
topic: native-dialog-evidence
type: investigation
status: proposed

# 네이티브 dialog 전환 근거 (MW-4, 후보 C3)

## 결론

- **계약을 유지하는 대안을 구현 후보로 제안**(아래 수용 기준 초안). 지금 사용자가 겪는 결함은 하나다: 다이얼로그·서랍을 연 채 브라우저 뒤로 가기를 하면 **주소는 이전 화면으로 바뀌고 다이얼로그는 열린 채 남는다**(4개 화면 모두, 실행 확인). Esc·Tab 갇힘·배경 포커스/클릭 차단·배경 휠 스크롤 차단은 지금 결함이 없다(실행 확인).
- 전환(`<dialog>`+`showModal()`)으로 승인을 요청할 근거는 약하다: 데스크톱 뒤로 가기는 브라우저 탐색이지 닫기 요청이 아니라 `<dialog>`도 이 결함을 고치지 않는다(추론). 안드로이드 뒤로 제스처를 닫기 요청으로 받는 이점은 재현하지 못했다(미확인).

## 재현 방법

- 임시 spec `99-mw4-dialog.spec.ts`(병합 안 함, 사본 `evidence/mw-3/`)를 report-only 합성 라운드(TT 측정과 같은 실행, 동작에 영향 없음)와, 보관한 임시 상태로 띄운 같은 바이너리(127.0.0.1:8795, :9909 아님)에서 다시 돌렸다. Chrome 157, Playwright 프로젝트 4개 전부(요구한 1440·400 포함), 5 통과.
- 다이얼로그 = 설정(`openSettings`, 400에서는 서랍을 거친다), 서랍 = `라이브러리 탐색`(768 미만에만 있다). 배경 = 리스트 보기 서재.
- (가) 서재 → 시리즈(SPA 이동) → 열기 → `page.goBack()` (나) Esc (다) 스크롤 영역 안·패널 밖 지점에서 `mouse.wheel(0,600)`, 패널 안 `wheel(0,3000)`, 400은 CDP `Input.synthesizeScrollGesture`(touch) (라) Tab 40회·Shift+Tab 5회, 배경 요소 `focus()`, 배경 클릭.
- 원시 출력: `~/.claude/herdr/handoff/zip-viewer/evidence/mw-3/mw4-run2.log`(최종), `run-report.log`의 `[mw4]` 줄(1차, 스크롤 대조 지점이 스크롤 영역 밖이라 무효).

## 결과

| 항목 | desktop-1440 다이얼로그 | mobile-400 다이얼로그 | mobile-400 서랍 |
| --- | --- | --- | --- |
| (가) 뒤로 가기 | `/series/mqvo…` → `/`, 다이얼로그 1개 남음 | 같음, 다이얼로그 2개(설정+서랍) 남음 | `/series/…` → `/`, 서랍 남음 |
| (나) Esc | 닫힘 | 닫힘 | 닫힘 |
| (다) 휠 — 대조(오버레이 없음) | 배경 scrollTop 0→464 | 0→600 | 0→600 |
| (다) 휠 — 배경 위 / 패널 안 | 0 / 0 (패널 자체는 304 스크롤) | 0 / 0 (패널 743) | 0 / 0 |
| (다) 터치 | 해당 없음 | 대조도 0 → 판정 불가 | 대조도 0 → 판정 불가 |
| (라) Tab | 40회 중 패널 밖 0, Shift+Tab 이탈 없음 | 같음 | 같음 |
| (라) 배경 포커스·클릭 | `focus()` 실패(`inert`), 클릭은 배경에 안 닿고 오버레이만 닫힘 | 같음 | 같음 |

laptop-1024·tablet-768도 같은 결과(대조 596·388).

## 판정 (지침 고정 링크는 MW-1 기록 `2026-11-22T02-17-13+0900--modern-web-guidance-audit.md`의 [g-dlg]·[g-back]·[g-scroll])

| 지침 항목 | 지금 사용자 결함 | 근거 |
| --- | --- | --- |
| dialog.md Rule 1(직접 만든 role·aria-modal·트랩·inert·Esc 금지) | 없음 | (나)·(라): 같은 효과를 이미 낸다. 지침 위반은 구현 방식이지 사용자 결함이 아니다 |
| platform-controls-dismiss-dialog | 있음(뒤로 가기) | (가): 뒤 화면만 이동하고 오버레이는 남는다. 안드로이드 제스처는 미확인 |
| prevent-page-scroll-under-modal-dialog | 휠은 없음, 터치는 미확인 | (다): 휠 대조 성공 후 0. 합성 터치는 대조조차 움직이지 않았다 |

한계: 안드로이드 뒤로 제스처를 데스크톱 Chrome의 `goBack()`으로 대신했다. 둘은 다른 신호다(제스처는 닫기 요청, `goBack`은 탐색). 실기기·Safari·Firefox는 재지 않았다.

## 계약을 유지하는 대안

- 지침 안: 없다. 지침 저장소(64a6d70)에 CloseWatcher 가이드는 없고(`grep -ril closewatcher guides` 0건), `overscroll-behavior` 처방은 `<dialog>`·`::backdrop` 전제이며 지금 휠 결함도 없다.
- 지침 밖(추론, 지원 범위 미확인): 경로가 바뀌면 열린 오버레이를 닫는다. `.dialog-backdrop` 행(`docs/ui-spec.md:759`)과 마크업은 그대로, 바꿀 파일은 오버레이·서랍 상태 저장소 `web/src/store/ui.ts`(`overlays`, `drawerOpen`)와 경로 변경을 구독할 곳(라우터를 가진 `web/src/App.tsx`), 그 테스트. **겹침**: `App.tsx`는 work/l-1이 바꾼다.
- 수용 기준 초안: (1) 다이얼로그·서랍을 연 채 `page.goBack()` 하면 오버레이 0개(새 e2e, 1440·400). (2) 기존 06-settings·07-responsive·02-palette e2e와 Overlays·shell 단위 테스트 통과. (3) 픽셀 기준선 불변. 뒤로 가기가 오버레이만 닫고 주소를 유지하게 할지(history 항목 추가)는 제품 결정이라 사용자에게 묻는다.

## 전환 비용 (만들지 않음 — 모두 추론)

- 코드: `components/ds/Dialog.tsx`, `components/shell/MobileDrawer.tsx`, `lib/modalLayer.ts`(284줄, `ScanLogPanel.tsx`·`AuthFlowHost.tsx`도 사용), `styles/base.css`(`.dialog-backdrop`·`.drawer-backdrop`).
- 테스트: `lib/modalLayer.test.tsx`, `components/ds/ds.test.tsx`, `components/shell/{shell,appShell}.test.tsx`, `features/overlays/{Overlays,SettingsDialog,CommandPalette,ShortcutsDialog,ScanLogPanel}.test.tsx`, `styles/{tokens,soft-ui}.test.ts`, e2e `11-contrast`(backdrop 대비)·`06-settings`·`07-responsive`. jsdom은 `showModal`이 없어 단위 테스트 환경 보강이 필요하다.
- ui-spec: `:759`(`.dialog-backdrop` → `::backdrop`, blur 위치), `:1934`(팔레트의 backdrop 배치), `:2144`(설정 안 스캔 로그 설명), `:712`(scrim 토큰 공유 설명).
- 픽셀 기준선(`docs/pixel-baseline/synthetic`): 팔레트 열린 장면 `step-06-4a/4b`(400·768)와 서랍 `step-06-11a-library-drawer-mobile-400`이 감시 대상이라 top layer·`::backdrop` 렌더 차이가 있으면 갱신해야 한다.
