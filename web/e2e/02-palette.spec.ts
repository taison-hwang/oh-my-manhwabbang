/**
 * impl-plan §6.3 step 6, assertion 4 — the command palette (FR-LIB-011).
 *
 * `Ctrl+K` from anywhere → type the 초성 `ㅁㅅ` → `↵` opens 미생.
 */

import {
  expect,
  gotoLibrary,
  resetLibraryState,
  SERIES,
  seriesId,
  shot,
  test,
} from './shelf'

test.beforeEach(async ({ page }) => {
  await resetLibraryState(page)
})

test('6.4 · Ctrl+K → ㅁㅅ → ↵ opens the 미생 series', async ({ page }, info) => {
  const sid = await seriesId(page, SERIES.misaeng)

  await gotoLibrary(page)

  // ui-spec §8.1: the binding is global and works even from inside a text
  // field, which is why it is bound in `lib/useHotkeys.ts` and not on the input.
  await page.keyboard.press('Control+k')
  const field = page.getByLabel('시리즈로 이동…')
  await expect(field).toBeVisible()

  await shot(page, info, 'step-06-4a-palette-open')

  await field.fill('ㅁㅅ')

  // The palette's search is the server's too (C-10): `?q=ㅁㅅ&limit=8`.
  //
  // Scoped to the palette's own listbox. A bare `getByRole('option')` also
  // matches the five `<option>` elements of the top bar's 정렬 `<select>`,
  // which have the implicit ARIA role — it resolved to 6, and the extra five
  // would have made the count assertion pass for the wrong reason at some other
  // library size.
  const options = page.getByRole('listbox', { name: '검색 결과' }).getByRole('option')
  await expect(options).toHaveCount(1)
  await expect(options.first()).toContainText('미생')
  await shot(page, info, 'step-06-4b-palette-chosung')

  await field.press('Enter')

  await expect(page).toHaveURL(new RegExp(`/series/${sid}$`))
  await expect(page.getByRole('heading', { level: 1, name: SERIES.misaeng })).toBeVisible()
  await expect(page.getByLabel('시리즈로 이동…')).toHaveCount(0)

  await shot(page, info, 'step-06-4c-palette-opened-series')
})

/**
 * modern-web-guidance forms/ime-safe-enter-submit: the ↵ that confirms a
 * Korean IME syllable is a keydown with `isComposing` set, and it must not open
 * the selected row. Chrome's CDP composition is the closest thing to a real
 * IME a headless browser has; the composing keydown it produces carries
 * `isComposing: true` and `keyCode: 229`, which the first assertion pins so the
 * test cannot pass on a plain ↵.
 */
test('6.4b · the ↵ that confirms IME composition opens nothing; the next ↵ does', async ({ page }) => {
  const sid = await seriesId(page, SERIES.misaeng)

  await gotoLibrary(page)
  const before = page.url()
  await page.keyboard.press('Control+k')
  const field = page.getByLabel('시리즈로 이동…')
  await expect(field).toBeVisible()
  // Recorded on <html>, which outlives the palette the second ↵ closes.
  const root = page.locator('html')
  await page.evaluate(() => {
    const html = document.documentElement
    document.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- 229 is the IME marker under test
        if (e.key === 'Enter') html.dataset.enterKeydowns = `${html.dataset.enterKeydowns ?? ''}${String(e.isComposing)}/${String(e.keyCode)};`
      },
      { capture: true },
    )
  })

  await field.fill('ㅁ')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'ㅅ', selectionStart: 1, selectionEnd: 1 })
  await expect(field).toHaveValue('ㅁㅅ')
  const options = page.getByRole('listbox', { name: '검색 결과' }).getByRole('option')
  await expect(options).toHaveCount(1)
  await expect(options.first()).toContainText('미생')

  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })

  await expect(root).toHaveAttribute('data-enter-keydowns', 'true/229;')
  await expect(field).toBeVisible()
  expect(page.url()).toBe(before)

  await cdp.send('Input.insertText', { text: 'ㅅ' })
  await expect(field).toHaveValue('ㅁㅅ')
  await field.press('Enter')

  await expect(root).toHaveAttribute('data-enter-keydowns', 'true/229;false/13;')
  await expect(page).toHaveURL(new RegExp(`/series/${sid}$`))
  await expect(page.getByLabel('시리즈로 이동…')).toHaveCount(0)
})
