/** App tokens for OPDS readers (A-27, ui-spec §8.9), run by 14-oidc.spec.ts. */
import type { Locator, Page } from '@playwright/test'

import { measureLocator } from './contrast'
import { expect, expectConsoleError, openSettings, test } from './shelf'

export interface AppTokenTools {
  signIn: (page: Page, user: 'alice' | 'bob') => Promise<URL>
  basePath: string
  /** Records a value, so that e2e-oidc.sh can search the server's files for it. */
  keep: (value: string) => void
  shotPath: (name: string) => string
}

/** What an OPDS reader sends: the token as the Basic password, no cookie. */
async function readFeed(address: string, token: string): Promise<{ status: number; body: string }> {
  const response = await fetch(address, {
    headers: { Authorization: `Basic ${Buffer.from(`reader:${token}`).toString('base64')}` },
  })
  return { status: response.status, body: await response.text() }
}

export function appTokenCases({ signIn, basePath, keep, shotPath }: AppTokenTools): void {
  const openPanel = async (page: Page): Promise<Locator> => {
    await openSettings(page)
    const panel = page.getByTestId('app-tokens-panel')
    await expect(panel).toBeVisible()
    return panel
  }

  const create = async (panel: Locator, name: string): Promise<string> => {
    await panel.getByLabel('토큰 이름').fill(name)
    await panel.getByRole('button', { name: '만들기' }).click()
    const value = await panel.getByLabel('토큰 값').inputValue()
    keep(value)
    return value
  }

  test('(o0) with the catalogue off, 설정 has no token section and asks nothing about it', async ({ page }) => {
    const asked: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/app-tokens')) asked.push(r.url())
    })
    await signIn(page, 'bob')
    await openSettings(page)
    await expect(page.getByTestId('account-panel')).toBeVisible()
    await expect(page.getByTestId('app-tokens-panel')).toHaveCount(0)
    expect(asked).toEqual([])
  })

  for (const user of ['alice', 'bob'] as const) {
    test(`(o1) @opds ${user} makes a token, reads the feed with it and revokes it, by keyboard alone`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await signIn(page, user)
      const panel = await openPanel(page)
      await panel.getByLabel('토큰 이름').focus()
      await page.keyboard.type('침실 리더')
      await page.keyboard.press('Enter')
      const field = panel.getByLabel('토큰 값')
      await expect(field).toBeFocused()
      const value = await field.inputValue()
      keep(value)
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/)
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(panel.getByRole('status')).toHaveText('복사했습니다')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value)

      const address = (await panel.getByTestId('opds-address').textContent()) ?? ''
      expect(address).toBe(`${new URL(page.url()).origin}${basePath}/opds/v1.2/catalog`)
      const feed = await readFeed(address, value)
      expect(feed.status, 'the address and the token as the screen gives them').toBe(200)
      expect(feed.body).toContain('<feed')
      expect((await fetch(address)).status).toBe(401)

      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(field).toHaveCount(0)
      await expect(panel.getByLabel('토큰 이름')).toBeFocused()

      const left = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), location.href, document.body.innerHTML]))
      expect(left).not.toContain(value)
      await page.reload()
      const again = await openPanel(page)
      const row = again.getByRole('listitem').filter({ hasText: '침실 리더' })
      await expect(row).toHaveText(/^침실 리더\d{4}\D\d{2}\D\d{2}에 만듦폐기$/)
      await expect(again.getByLabel('토큰 값')).toHaveCount(0)

      await row.getByRole('button', { name: '침실 리더 폐기' }).focus()
      await page.keyboard.press('Enter')
      await expect(row.getByRole('button', { name: '취소' })).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Enter')
      await expect(row).toHaveCount(0)
      await expect(again.getByRole('heading', { name: '리더용 앱 토큰' })).toBeFocused()
      expect((await readFeed(address, value)).status, 'the request after 폐기').toBe(401)
    })
  }

  test('(o2) @opds the eleventh token, a server error and no connection say why and keep the name', async ({
    page,
    context,
  }) => {
    expectConsoleError(page, /status of (409|500)/, 'the refusals this case provokes')
    expectConsoleError(page, /ERR_INTERNET_DISCONNECTED/, 'the writes sent while offline')
    await signIn(page, 'alice')
    const panel = await openPanel(page)
    for (let i = 1; i <= 10; i++) {
      await create(panel, `토큰 ${String(i)}`)
      await panel.getByRole('button', { name: '닫기' }).click()
      await expect(panel.getByRole('listitem')).toHaveCount(i)
    }
    const name = panel.getByLabel('토큰 이름')
    await name.fill('열한 번째')
    await panel.getByRole('button', { name: '만들기' }).click()
    await expect(panel.getByRole('alert')).toContainText('10개까지')
    await expect(name).toHaveValue('열한 번째')

    await panel.getByRole('button', { name: '토큰 10 폐기', exact: true }).click()
    await panel.getByRole('button', { name: '토큰 10 폐기 확인' }).click()
    await expect(panel.getByRole('listitem')).toHaveCount(9)

    await page.route('**/api/app-tokens', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x"}}' })
        : route.fallback(),
    )
    await panel.getByRole('button', { name: '만들기' }).click()
    await expect(panel.getByRole('alert')).toContainText('처리하지 못했습니다')
    await expect(name).toHaveValue('열한 번째')
    await page.unroute('**/api/app-tokens')
    await panel.getByRole('button', { name: '만들기' }).click()
    keep(await panel.getByLabel('토큰 값').inputValue())
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await panel.getByRole('button', { name: '닫기' }).click()

    // Offline, a write fails where it is seen and is not sent later, after 취소 or a closed dialog.
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/api/app-tokens') && r.method() !== 'GET') writes.push(r.method())
    })
    await context.setOffline(true)
    await name.fill('오프라인 리더')
    await panel.getByRole('button', { name: '만들기' }).click()
    await expect(panel.getByRole('alert')).toHaveText('요청을 보내지 못했습니다.')
    await expect(name).toHaveValue('오프라인 리더')
    const revoke = panel.getByRole('button', { name: '토큰 1 폐기', exact: true })
    await revoke.click()
    await panel.getByRole('button', { name: '토큰 1 폐기 확인', exact: true }).click()
    await expect(panel.getByRole('alert')).toHaveText('요청을 보내지 못했습니다.')
    await expect(revoke).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: '설정' })).toHaveCount(0)
    await context.setOffline(false)
    writes.length = 0
    await page.waitForTimeout(1500)
    const list = await page.evaluate(async (url) => (await (await fetch(url)).json()) as { tokens: unknown[] }, `${basePath}/api/app-tokens`)
    expect(list.tokens, 'nothing was made or revoked on reconnecting').toHaveLength(10)
    expect(writes, 'no write went out on reconnecting').toEqual([])
  })

  for (const write of ['create', 'revoke'] as const) {
    test(`(o4) @opds the list read right after a ${write} drops, and is right again once back online`, async ({
      page,
      context,
    }) => {
      expectConsoleError(page, /ERR_INTERNET_DISCONNECTED/, 'the list read this case cuts off')
      await signIn(page, 'bob')
      const panel = await openPanel(page)
      if (write === 'revoke') {
        await create(panel, '거실')
        await panel.getByRole('button', { name: '닫기' }).click()
        await expect(panel.getByRole('listitem')).toHaveCount(1)
      } else {
        await expect(panel.getByText('만든 토큰이 없습니다.')).toBeVisible()
      }
      const api = '**/api/app-tokens'
      let cut = false
      await page.route(api, async (route) => {
        if (route.request().method() === 'GET' && !cut) {
          cut = true
          await context.setOffline(true)
        }
        await route.continue()
      })
      if (write === 'create') {
        const value = await create(panel, '거실')
        await panel.getByRole('button', { name: '닫기' }).click()
        expect(value).not.toBe('')
      } else {
        await panel.getByRole('button', { name: '거실 폐기', exact: true }).click()
        await panel.getByRole('button', { name: '거실 폐기 확인' }).click()
      }
      await expect.poll(() => cut).toBe(true)
      // Long enough for every retry of the read to fail, were they not held for the reconnect.
      await page.waitForTimeout(4000)
      await page.unroute(api)
      await context.setOffline(false)
      if (write === 'create') await expect(panel.getByRole('listitem').filter({ hasText: '거실' })).toHaveCount(1)
      else await expect(panel.getByText('만든 토큰이 없습니다.')).toBeVisible()
      if (write === 'create') {
        await panel.getByRole('button', { name: '거실 폐기', exact: true }).click()
        await panel.getByRole('button', { name: '거실 폐기 확인' }).click()
        await expect(panel.getByRole('listitem')).toHaveCount(0)
      }
    })
  }

  test('(o3) @opds at 400px nothing overflows, every word is readable, and the value copies by hand', async ({ page }) => {
    // Plain http on a LAN is not a secure context, and there the browser has no clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined })
    })
    await signIn(page, 'bob')
    await page.setViewportSize({ width: 400, height: 900 })
    const panel = await openPanel(page)
    const value = await create(panel, '가'.repeat(40))
    await expect(panel.getByRole('listitem')).toHaveCount(1)
    await panel.getByRole('button', { name: '복사' }).click()
    await expect(panel.getByRole('status')).toHaveText('선택해 두었습니다. 직접 복사하세요.')
    expect(
      await panel.getByLabel('토큰 값').evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)),
    ).toBe(value)

    const wide = await page.getByRole('dialog', { name: '설정' }).evaluate((dialog) => {
      const right = dialog.getBoundingClientRect().right
      const out = [...dialog.querySelectorAll('[data-testid="app-tokens-panel"] *')]
        .filter((el) => el.getBoundingClientRect().right > right + 0.5)
        .map((el) => el.outerHTML.slice(0, 80))
      return { out, scrolls: dialog.scrollWidth > dialog.clientWidth + 1 }
    })
    expect(wide).toEqual({ out: [], scrolls: false })

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
      const marks: [string, Locator][] = [
        ['title', panel.getByRole('heading')],
        ['intro', panel.locator('p').first()],
        ['address', panel.getByTestId('opds-address')],
        ['field names', panel.locator('dt').first()],
        ['once', panel.getByText('이 값은 지금만')],
        ['value', panel.getByLabel('토큰 값')],
        ['copy', panel.getByRole('button', { name: '복사' })],
        ['close', panel.getByRole('button', { name: '닫기' })],
        ['note', panel.getByRole('status')],
        ['made', panel.getByText('에 만듦')],
        ['revoke', panel.getByRole('button', { name: /폐기$/ })],
      ]
      for (const [label, mark] of marks) {
        await mark.scrollIntoViewIfNeeded()
        const m = await measureLocator(page, mark, label)
        expect(m.measuredRatio, `${label} (${scheme})`).toBeGreaterThanOrEqual(4.5)
      }
      await panel.scrollIntoViewIfNeeded()
      await page.screenshot({ path: shotPath(`app-tokens-400-${scheme}.png`), mask: [panel.getByLabel('토큰 값')] })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({ path: shotPath('app-tokens-1440.png'), mask: [panel.getByLabel('토큰 값')] })
    await panel.getByRole('button', { name: '닫기' }).click()
    await panel.getByRole('button', { name: /폐기$/ }).click()
    await panel.getByRole('button', { name: /폐기 확인$/ }).click()
    await expect(panel.getByRole('listitem')).toHaveCount(0)
  })
}
