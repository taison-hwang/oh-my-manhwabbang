/**
 * E-77 — 표시 보정: brightness, contrast and automatic levels, drawn by the
 * browser over pages the server sends untouched.
 *
 * Levels depend on what the page looks like, and no page of the synthetic tree
 * is faded, blank or line art, so those tests answer the page requests with
 * pages drawn here. Everything about the server's own bytes runs unrouted:
 * `page.route` also turns the HTTP cache off.
 */

import { createHash } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'

import type { Locator, Page } from '@playwright/test'

import {
  booksOf,
  clearProgress,
  currentPage,
  expect,
  leaveBook,
  openViewerDirect,
  resetBookPrefs,
  SERIES,
  seriesId,
  setViewerSeg,
  standBackFromChrome,
  test,
  viewer,
  viewerBottomBar,
  waitForPage,
  wakeChrome,
  watchProgressWrites,
} from './shelf'

const STORAGE_KEY = 'shelf.display'

const toggle = (page: Page): Locator => page.locator('[data-role="display-toggle"]')
const panel = (page: Page): Locator => page.getByRole('group', { name: '표시 보정' })
const badge = (page: Page): Locator => page.locator('[data-role="display-badge"]')
const status = (page: Page): Locator => page.locator('[data-role="viewer-status"]')
const inPanel = (page: Page, name: string): Locator => panel(page).getByRole('button', { name })
const stored = (page: Page): Promise<string | null> =>
  page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)

/** The filter each page on the stage is really drawn with, one entry per distinct value. */
async function filters(page: Page): Promise<string[]> {
  return page
    .locator('[data-role="page-frame"] img')
    .evaluateAll((images) => [...new Set(images.map((img) => getComputedStyle(img).filter))])
}

async function openBook(
  page: Page,
  series: string,
  atPage: number,
  minPages = 1,
): Promise<{ sid: string; bid: string }> {
  const sid = await seriesId(page, series)
  const book = (await booksOf(page, sid)).find((b) => b.status === 'ok' && b.page_count >= minPages)
  expect(book, `${series} must have a volume of at least ${String(minPages)} pages`).toBeDefined()
  const bid = book?.id ?? ''
  await resetBookPrefs(page, bid)
  watchProgressWrites(page)
  await openViewerDirect(page, sid, bid, atPage)
  await waitForPage(page)
  return { sid, bid }
}

async function openPanel(page: Page): Promise<void> {
  await wakeChrome(page)
  await toggle(page).click()
  await expect(panel(page)).toBeVisible()
}

async function slide(page: Page, name: string, value: number): Promise<void> {
  await page.getByRole('slider', { name }).fill(String(value))
}

// ---------------------------------------------------------------------------
// Pages drawn here
// ---------------------------------------------------------------------------

/** An 8-bit grey PNG. */
function png(width: number, height: number, grey: (x: number, y: number) => number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  const rows = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rows[y * (width + 1) + x + 1] = grey(x, y)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const flat = (value: number): Buffer => png(120, 180, () => value)
/** A third of ink on paper. */
const inked = (ink: number, paper: number): Buffer =>
  png(120, 180, (x) => (x < 40 ? ink : paper))

async function servePages(
  page: Page,
  draw: (n: number) => { contentType?: string; body: Buffer },
): Promise<void> {
  await page.route(/\/api\/books\/[^/]+\/pages\/\d+/, async (route) => {
    const n = Number(/\/pages\/(\d+)/.exec(route.request().url())?.[1])
    await route.fulfill({ contentType: 'image/png', ...draw(n) })
  })
}

/** The black and white points a levels filter stands for. */
function levelsOf(filter: string): { black: number; white: number } {
  const [brightness = NaN, contrast = NaN] = [...filter.matchAll(/\(([\d.]+)\)/g)].map((m) => Number(m[1]))
  const black = ((contrast - 1) * 255) / (2 * brightness * contrast)
  return { black: Math.round(black), white: Math.round(black + 255 / (brightness * contrast)) }
}

// ---------------------------------------------------------------------------

test('E-77 · off until asked; on in every display mode; original and back; reset forgets', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const seen: string[] = []
    Object.assign(window, { __csp: seen })
    document.addEventListener('securitypolicyviolation', (e) => seen.push(e.violatedDirective))
  })
  const { bid } = await openBook(page, SERIES.wheel, 2)
  try {
    expect(await filters(page)).toEqual(['none'])
    await expect(badge(page)).toHaveCount(0)
    await wakeChrome(page)
    await expect(toggle(page)).toHaveText('보정')

    await openPanel(page)
    await slide(page, '밝기', 120)
    await slide(page, '대비', 130)
    const corrected = 'brightness(1.2) contrast(1.3)'
    expect(await filters(page)).toEqual([corrected])
    for (const mode of ['spread', 'vertical', 'single']) {
      await setViewerSeg(page, '표시 모드', mode)
      await expect(page.locator('[data-role="stage"]')).toHaveAttribute('data-mode', mode)
      if (mode !== 'single') {
        expect(await page.locator('[data-role="page-frame"]').count(), mode).toBeGreaterThan(1)
      }
      expect(await filters(page), mode).toEqual([corrected])
    }

    await expect(toggle(page)).toHaveText('보정 켜짐')
    await inPanel(page, '원본 보기').click()
    expect(await filters(page)).toEqual(['none'])
    await expect(toggle(page)).toHaveText('보정 · 원본 보는 중')
    await inPanel(page, '원본 보기').click()
    expect(await filters(page)).toEqual([corrected])

    await standBackFromChrome(page)
    await expect(viewer(page)).toHaveAttribute('data-chrome', 'hidden')
    await expect(badge(page)).toHaveText('보정 중')
    await page.keyboard.press('b')
    await expect(badge(page)).toHaveText('원본')
    expect(await filters(page)).toEqual(['none'])
    await page.keyboard.press('b')
    expect(await filters(page)).toEqual([corrected])
    await expect(viewer(page), 'B does not summon the chrome').toHaveAttribute('data-chrome', 'hidden')

    expect(await stored(page)).toContain(bid)
    await wakeChrome(page)
    await inPanel(page, '초기화').click()
    expect(await filters(page)).toEqual(['none'])
    expect(await stored(page)).toBeNull()
    await standBackFromChrome(page)
    await expect(viewer(page)).toHaveAttribute('data-chrome', 'hidden')
    await expect(badge(page)).toHaveCount(0)

    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([])
  } finally {
    await leaveBook(page, bid)
    await resetBookPrefs(page, bid)
  }
})

test('E-77 · 자동 레벨 is worked out once and holds for twenty page turns', async ({ page }) => {
  // Page 10 is the press; its five pages read 30..34, and no later page agrees.
  await servePages(page, (n) => ({ body: inked(n >= 10 && n <= 14 ? n + 20 : (n * 7) % 60, 224) }))
  const { bid } = await openBook(page, SERIES.battleRoyale, 10, 40)
  try {
    await openPanel(page)
    await inPanel(page, '자동 레벨').click()
    await expect(panel(page)).toContainText('자동 레벨 포함')
    const [fixed = ''] = await filters(page)
    expect(levelsOf(fixed)).toEqual({ black: 32, white: 224 })

    for (let turn = 1; turn <= 20; turn++) {
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => currentPage(page)).toBe(10 + turn)
      await waitForPage(page)
      expect(await filters(page), `turn ${String(turn)}`).toEqual([fixed])
    }
  } finally {
    await leaveBook(page, bid)
  }
})

test('E-77 · 자동 레벨 leaves dark and blank pages alone, and says there is nothing to fix', async ({
  page,
}) => {
  const pages = [
    flat(0),
    flat(255),
    png(120, 180, (x) => 16 + Math.floor((x * 48) / 120)),
    png(120, 180, (x, y) => (x < 40 && y < 30 ? 255 : 0)),
  ]
  await servePages(page, (n) => ({ body: pages[n % pages.length] ?? flat(0) }))
  const { bid } = await openBook(page, SERIES.battleRoyale, 1, 10)
  try {
    await openPanel(page)
    await inPanel(page, '자동 레벨').click()
    await expect(panel(page)).toContainText('고칠 것이 없습니다')
    await expect(status(page)).toContainText('고칠 것이 없습니다')
    expect(await filters(page)).toEqual(['none'])
    expect(await stored(page)).toBeNull()
  } finally {
    await leaveBook(page, bid)
  }
})

test('E-77 · 자동 레벨 reads thin ink lines at their own darkness', async ({ page }) => {
  const lines = png(1600, 2400, (x, y) => (x % 30 < 3 || y % 30 < 3 ? 40 : 226))
  await servePages(page, () => ({ body: lines }))
  const { bid } = await openBook(page, SERIES.battleRoyale, 1, 10)
  try {
    await openPanel(page)
    await inPanel(page, '자동 레벨').click()
    await expect(panel(page)).toContainText('자동 레벨 포함')
    const [filter = ''] = await filters(page)
    const { black, white } = levelsOf(filter)
    expect(Math.abs(black - 40), `black ${String(black)}`).toBeLessThanOrEqual(1)
    expect(Math.abs(white - 226), `white ${String(white)}`).toBeLessThanOrEqual(1)
  } finally {
    await leaveBook(page, bid)
  }
})

test('E-77 · the setting comes back with its own volume and stays off the next one', async ({ page }) => {
  const sid = await seriesId(page, SERIES.steel)
  const books = (await booksOf(page, sid)).filter((b) => b.status === 'ok')
  const [first, second] = books
  expect(second, '강철 has a second volume').toBeDefined()
  const [bid, next, last] = [first?.id ?? '', second?.id ?? '', first?.page_count ?? 1]
  await resetBookPrefs(page, bid)
  await resetBookPrefs(page, next)
  watchProgressWrites(page)
  await openViewerDirect(page, sid, bid, last)
  await waitForPage(page)
  try {
    await openPanel(page)
    await slide(page, '밝기', 125)
    expect(await filters(page)).toEqual(['brightness(1.25)'])
    await page.locator('[data-role="next-volume-card"]').getByRole('button', { name: /다음 권 읽기/ }).click()
    await expect(page).toHaveURL(new RegExp(`/books/${next}`))
    await waitForPage(page)
    expect(await filters(page)).toEqual(['none'])
    await expect(toggle(page)).toHaveText('보정')

    await openViewerDirect(page, sid, bid, 1)
    await waitForPage(page)
    expect(await filters(page)).toEqual(['brightness(1.25)'])
    await expect(badge(page)).toHaveText('보정 중')
  } finally {
    await leaveBook(page, bid)
    await clearProgress(page, next)
  }
})

test('E-77 · the server’s pages are the same bytes, and none is fetched again', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  const urls = new Map<string, string>()
  const fetched: string[] = []
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    if (/\/pages\/\d+/.test(response.url) && !response.fromDiskCache) urls.set(requestId, response.url)
  })
  cdp.on('Network.loadingFinished', ({ requestId }) => {
    const url = urls.get(requestId)
    if (url !== undefined) fetched.push(url)
  })

  const { bid } = await openBook(page, SERIES.wheel, 2, 7)
  const served = async (): Promise<unknown[]> =>
    Promise.all(
      [1, 2, 3, 4, 5, 6].map(async (n) => {
        const response = await page.request.get(`/api/books/${bid}/pages/${String(n)}`)
        const { etag, 'cache-control': cacheControl, 'content-length': length } = response.headers()
        const sha = createHash('sha256').update(await response.body()).digest('hex')
        return { n, status: response.status(), etag, cacheControl, length, sha }
      }),
    )
  const csp = async (): Promise<string | undefined> =>
    (await page.request.get('/')).headers()['content-security-policy']
  try {
    // The page, the four the prefetch warms and the one behind.
    await expect.poll(() => new Set(fetched).size).toBe(6)
    const [before, policy] = [await served(), await csp()]
    expect(policy).toContain("default-src 'self'")
    const count = fetched.length

    await openPanel(page)
    await slide(page, '밝기', 120)
    await slide(page, '대비', 80)
    await inPanel(page, '자동 레벨').click()
    await expect(status(page)).toContainText(/자동 레벨 포함|고칠 것이 없습니다/)
    await inPanel(page, '원본 보기').click()
    await inPanel(page, '원본 보기').click()
    await inPanel(page, '초기화').click()
    await slide(page, '밝기', 110)

    expect(fetched.slice(count), 'no page went over the network again').toEqual([])
    expect(await served()).toEqual(before)
    expect(await csp()).toBe(policy)
  } finally {
    await leaveBook(page, bid)
  }
})

test('E-77 · every control is reached and worked by the keyboard, and the changes are announced', async ({
  page,
}) => {
  const { bid } = await openBook(page, SERIES.wheel, 2)
  const tabTo = async (target: Locator): Promise<void> => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      if (await target.evaluate((el) => el === document.activeElement)) return
    }
    throw new Error('Tab never reached the control')
  }
  try {
    await page.keyboard.press('h')
    await tabTo(toggle(page))
    await page.keyboard.press('Enter')
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')

    await tabTo(page.getByRole('slider', { name: '밝기' }))
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    expect(await filters(page)).toEqual(['brightness(1.1)'])
    expect(await currentPage(page), 'the arrow is the slider’s').toBe(2)
    await expect(status(page)).toContainText('표시 보정 적용 중')
    await page.keyboard.press('b')
    expect(await filters(page)).toEqual(['none'])
    await page.keyboard.press('b')

    await tabTo(inPanel(page, '원본 보기'))
    await page.keyboard.press('Enter')
    await expect(inPanel(page, '원본 보기')).toHaveAttribute('aria-pressed', 'true')
    await expect(status(page)).toContainText('원본을 보고 있습니다')

    await tabTo(inPanel(page, '초기화'))
    await page.keyboard.press('Enter')
    expect(await filters(page)).toEqual(['none'])
    await expect(status(page)).toContainText('표시 보정을 껐습니다')
    await expect(inPanel(page, '초기화')).toBeFocused()
  } finally {
    await leaveBook(page, bid)
  }
})

test('E-77 · the panel fits the bar at this width and never shares it with the strip', async ({ page }) => {
  const { bid } = await openBook(page, SERIES.wheel, 2)
  try {
    await openPanel(page)
    // The longest the bar and the panel ever read.
    await slide(page, '밝기', 150)
    await inPanel(page, '자동 레벨').click()
    await expect(status(page)).toContainText(/자동 레벨 포함|고칠 것이 없습니다/)
    await inPanel(page, '원본 보기').click()

    const bar = viewerBottomBar(page)
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const barBox = await bar.boundingBox()
    const viewBox = await viewer(page).boundingBox()
    expect((barBox?.y ?? 0) + (barBox?.height ?? 0)).toBeLessThanOrEqual((viewBox?.height ?? 0) + 0.5)
    const boxes = await bar.locator('button, input').evaluateAll((els) =>
      els.map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect()
        return { left, right, top, bottom }
      }),
    )
    for (const [i, a] of boxes.entries()) {
      expect(a.left).toBeGreaterThanOrEqual(0)
      expect(a.right).toBeLessThanOrEqual(viewBox?.width ?? 0)
      for (const b of boxes.slice(i + 1)) {
        const overlap =
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
        expect(overlap, `controls overlap: ${JSON.stringify([a, b])}`).toBe(false)
      }
    }
    const slider = await page.locator('[data-role="page-slider"]').boundingBox()
    expect(slider?.width ?? 0, 'the page slider keeps room to travel').toBeGreaterThan(130)

    const strip = page.locator('[data-role="thumbnail-strip"]')
    await page.locator('[data-role="strip-toggle"]').click()
    await expect(strip).toBeVisible()
    await expect(panel(page)).toHaveCount(0)
    await toggle(page).click()
    await expect(panel(page)).toBeVisible()
    await expect(strip).toHaveCount(0)
  } finally {
    await leaveBook(page, bid)
  }
})

test('E-77 · a PDF page is corrected like any other', async ({ page }) => {
  // 미생 has one volume, and the progress 05-pdf-and-large leaves on it is part of
  // the library shots of the next viewport: nothing here may write or clear it.
  await page.route('**/api/books/*/progress', async (route) => {
    const { page: last_page } = route.request().postDataJSON() as { page: number }
    await route.fulfill({
      json: { last_page, page_count: 1, completed: false, started_at: 1, updated_at: 1, stale: false },
    })
  })
  const { bid } = await openBook(page, SERIES.misaeng, 1)
  const progress = async (): Promise<unknown> =>
    ((await (await page.request.get(`/api/books/${bid}`)).json()) as { progress: unknown }).progress
  const before = await progress()
  await openPanel(page)
  await slide(page, '밝기', 120)
  expect(await filters(page)).toEqual(['brightness(1.2)'])
  await inPanel(page, '자동 레벨').click()
  await expect(status(page)).toContainText(/자동 레벨 포함|고칠 것이 없습니다/)
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
  expect(await progress()).toEqual(before)
})

/** 120 × 180, ink 32 on paper 224, written by ImageMagick. */
const FORMATS = {
  webp: 'UklGRjQAAABXRUJQVlA4TCgAAAAvd8AsAA9wEOCDAB8EeP4DD2TSNnUw/+7mZBZ6jYj+T8BkDUDPAzUB',
  avif: 'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAD6AAEAAAAAAAAAVAAAACNpaW5mAAAAAAABAAAAFWluZmUCAAAAAAEAAGF2MDEAAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgQAMAAAAABRpc3BlAAAAAAAAAHgAAAC0AAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAABcbWRhdBIACgkYGfvZsEBDQaEyRUQYAAAFALhnBdPJ6epIpkIunMsa4k90STFuaY+eAc8Lc2zjGJKfCBq3Urm+0+sv4Ip6zYKPgM2S3hrAxjO6GjGKpl1M4A==',
}

for (const [format, base64] of Object.entries(FORMATS)) {
  test(`E-77 · a ${format} page is read and corrected`, async ({ page }) => {
    await servePages(page, () => ({
      contentType: `image/${format}`,
      body: Buffer.from(base64, 'base64'),
    }))
    const { bid } = await openBook(page, SERIES.wheel, 2)
    try {
      await openPanel(page)
      await inPanel(page, '자동 레벨').click()
      await expect(panel(page)).toContainText('자동 레벨 포함')
      const { black, white } = levelsOf((await filters(page))[0] ?? '')
      expect(Math.abs(black - 32), `black ${String(black)}`).toBeLessThanOrEqual(2)
      expect(Math.abs(white - 224), `white ${String(white)}`).toBeLessThanOrEqual(2)
    } finally {
      await leaveBook(page, bid)
    }
  })
}
