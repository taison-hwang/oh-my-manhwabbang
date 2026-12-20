/**
 * Ruling **E-74** in the browser: `auth.mode: oidc` against the real binary and
 * a fake uni-auth (`tools/fakeoidc`). Run by `make e2e-synthetic-oidc`
 * (`scripts/e2e/e2e-oidc.sh`) under `playwright.oidc.config.ts`; the other rounds'
 * config ignores this file, because their servers have no oidc mode.
 *
 * Time is moved by rewriting the session row in `auth.db` (`reauth_at`,
 * `expires_at`), which is what fifteen minutes or twelve hours passing would
 * leave there; the server reads the row on every request (E-74 §2.7). The
 * server's own checks are not touched and nothing sleeps.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test'

import {
  BASE_PATH,
  SERIES,
  expect,
  expectConsoleError,
  openSettings,
  openViewerDirect,
  seriesTile,
  test,
  viewer,
  viewerTopBar,
  wakeChrome,
  waitForProgressWrite,
} from './shelf'
import { appTokenCases } from './apptokens'
import { signupApprovalCases } from './signup'

function env(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set; run this spec through scripts/e2e/e2e-oidc.sh`)
  }
  return value
}

const BASE = env('PLAYWRIGHT_BASE_URL')
const ISSUER = env('SHELF_E2E_OIDC_ISSUER')
const AUTH_DB = env('SHELF_E2E_OIDC_AUTH_DB')
const SUB = {
  alice: env('SHELF_E2E_OIDC_ALICE'),
  bob: env('SHELF_E2E_OIDC_BOB'),
  mallory: env('SHELF_E2E_OIDC_MALLORY'),
} as const
type User = keyof typeof SUB
// Step 6 of e2e-oidc.sh (display profiles on) only; empty in step 5.
const SUB_CAROL = process.env.SHELF_E2E_OIDC_CAROL ?? ''
const SUB_DAVE = process.env.SHELF_E2E_OIDC_DAVE ?? ''
const SUB_FRANK = process.env.SHELF_E2E_OIDC_FRANK ?? ''
const LONG_NAME = process.env.SHELF_E2E_OIDC_LONG_NAME ?? ''
const LONG_EMAIL = process.env.SHELF_E2E_OIDC_LONG_EMAIL ?? ''
const ERIN_EMAIL = process.env.SHELF_E2E_OIDC_ERIN_EMAIL ?? ''
const MARKUP_NAME = '<img src=x onerror=alert(1)>'
// Where MB-6's evidence screenshots go when set; otherwise each test's own output directory.
const SHOTS_DIR = process.env.SHELF_E2E_SHOTS_DIR ?? ''

function shotPath(name: string): string {
  return SHOTS_DIR === '' ? test.info().outputPath(name) : join(SHOTS_DIR, name)
}
const PROFILE_KEYS = ['email', 'email_verified', 'name', 'avatar_url', 'login_provider', 'profile_updated_at']

/** The library's top bar (MB-6): who is signed in and the logout sit at its right end. */
function libraryHeader(page: Page) {
  return page.getByRole('banner')
}

const SID_COOKIE = '__Host-shelf_sid'
const LOGIN_COOKIE = '__Host-shelf_login'
const WHEEL = SERIES.wheel

interface FakeEvent {
  endpoint: 'authorize' | 'end_session'
  prompt?: string
  outcome: string
  sub?: string
  id_token_hint?: boolean
}

async function fakeEvents(): Promise<FakeEvent[]> {
  const response = await fetch(`${ISSUER}/_fake/events`)
  return (await response.json()) as FakeEvent[]
}

/** Runs one statement against auth.db and returns how many rows it changed. */
function authDb(sql: string, ...params: string[]): number {
  const out = execFileSync(
    'python3',
    [
      '-I',
      '-c',
      'import sqlite3, sys\n' +
        'c = sqlite3.connect(sys.argv[1], timeout=10)\n' +
        'n = c.execute(sys.argv[2], sys.argv[3:]).rowcount\n' +
        'c.commit()\n' +
        'print(n)',
      AUTH_DB,
      sql,
      ...params,
    ],
    { encoding: 'utf8' },
  )
  return Number(out.trim())
}

async function sidCookie(context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === SID_COOKIE)
}

async function sessionHash(context: BrowserContext): Promise<string> {
  const cookie = await sidCookie(context)
  expect(cookie, `${SID_COOKIE} must be set`).toBeDefined()
  return createHash('sha256')
    .update(cookie?.value ?? '')
    .digest('hex')
}

/** Ages the session's last re-authentication to `minutesAgo` minutes before now. */
function setReauthAgo(hash: string, minutesAgo: number): void {
  const n = authDb(
    "UPDATE oidc_sessions SET reauth_at = CAST(strftime('%s','now') AS INTEGER) - ? WHERE id_hash = ?",
    String(minutesAgo * 60),
    hash,
  )
  expect(n, 'exactly one session row was aged').toBe(1)
}

/** The server's sign-in page is a 401 document (E-74 §2.18), which Chrome logs. */
function declareSignInPage(page: Page): void {
  expectConsoleError(page, /status of 401/, 'the sign-in page without a session answers 401')
}

/** The sign-in page of the fake: press the user's button. */
async function chooseUser(page: Page, user: User | 'dave' | 'erin' | 'frank'): Promise<void> {
  await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()
  await page.getByRole('button', { name: `${user}로 로그인` }).click()
}

/**
 * Opens `path` without a session, which shows the server's sign-in page, and
 * signs in as `user`. Returns where the browser ended up.
 */
async function signIn(page: Page, user: User | 'erin' | 'frank', path = `${BASE_PATH}/`): Promise<URL> {
  declareSignInPage(page)
  await page.goto(path)
  await expect(page.getByText('계속하려면 로그인하세요.')).toBeVisible()
  await page.getByRole('link', { name: 'uni-auth로 로그인' }).click()
  const callback = page.waitForResponse((r) => r.url().startsWith(`${BASE}${BASE_PATH}/api/auth/oidc/callback`))
  await chooseUser(page, user)
  expect((await callback).status(), 'the callback answers with the redirect to `return`').toBe(302)
  await page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith(`${BASE_PATH}/api/`))
  return new URL(page.url())
}

/** A second browser for another user; its console is not guarded. */
async function otherUser(browser: Browser, user: User): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE })
  const page = await context.newPage()
  await signIn(page, user)
  return { context, page }
}

interface ApiResult {
  status: number
  body: unknown
}

/**
 * A request made by the page itself, so the browser attaches the session cookie
 * and `Origin` as it does for the SPA. Playwright's own request client does not
 * send a `Secure` cookie to an http origin, even a loopback one.
 */
async function api(page: Page, method: string, url: string, data?: unknown): Promise<ApiResult> {
  return page.evaluate(
    async ({ method, url, data }) => {
      const init: RequestInit = { method, credentials: 'same-origin' }
      if (data !== undefined) {
        init.headers = { 'Content-Type': 'application/json' }
        init.body = JSON.stringify(data)
      }
      const response = await fetch(url, init)
      const text = await response.text()
      let body: unknown = text
      try {
        body = JSON.parse(text)
      } catch {
        /* not JSON */
      }
      return { status: response.status, body }
    },
    { method, url, data },
  )
}

async function apiGet<T>(page: Page, url: string): Promise<T> {
  const { status, body } = await api(page, 'GET', url)
  expect(status, `GET ${url}`).toBe(200)
  return body as T
}

function reasonOf(result: ApiResult): string {
  const body = result.body as { error?: { detail?: { reason?: string } } } | null
  return `${String(result.status)} ${body?.error?.detail?.reason ?? '-'}`
}

interface Facts {
  cloverSid: string
  cloverBook: string
  wheelSid: string
}

async function facts(page: Page): Promise<Facts> {
  const series = await apiGet<{ items: { id: string; name: string }[] }>(page, '/api/series?limit=200&sort=name')
  const find = (name: string): string => {
    const hit = series.items.find((s) => s.name === name)
    expect(hit, `the oidc round's library must contain ${name}`).toBeDefined()
    return hit?.id ?? ''
  }
  const cloverSid = find(SERIES.clover)
  const detail = await apiGet<{ books: { id: string }[] }>(page, `/api/series/${cloverSid}`)
  return { cloverSid, cloverBook: detail.books[0]?.id ?? '', wheelSid: find(WHEEL) }
}

interface BookState {
  progress: { last_page: number } | null
  cover: unknown
  cover_cv: string
}

async function book(page: Page, bid: string): Promise<BookState> {
  return apiGet<BookState>(page, `/api/books/${bid}`)
}

test.describe.configure({ mode: 'serial' })

test.describe('E-74 oidc mode', () => {
  test('(a) a visit without a session signs in and comes back to the page it asked for', async ({
    page,
    context,
    browser,
  }) => {
    const { context: probe, page: probePage } = await otherUser(browser, 'alice')
    const { cloverSid } = await facts(probePage)
    await probe.close()

    const before = (await fakeEvents()).length
    const target = `/series/${cloverSid}?from=e2e`
    const landed = await signIn(page, 'alice', target)
    expect(landed.pathname + landed.search, 'E-74 §2.5: the callback returns to `return`').toBe(target)
    await expect(page.getByRole('heading', { name: SERIES.clover })).toBeVisible()

    const firstEntry = (await fakeEvents()).slice(before).filter((e) => e.endpoint === 'authorize')
    expect(firstEntry, 'a first entry carries no prompt (E-74 §2.5)').toEqual([
      { endpoint: 'authorize', outcome: 'page' },
      { endpoint: 'authorize', outcome: 'code', sub: SUB.alice },
    ])

    const cookie = await sidCookie(context)
    expect(cookie).toMatchObject({
      path: '/',
      domain: new URL(page.url()).hostname,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    })
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const ttl = (cookie?.expires ?? 0) - Date.now() / 1000
    expect(Math.abs(ttl - 2_592_000), 'Max-Age=2592000 (E-74 §2.4)').toBeLessThan(120)
    expect((await context.cookies()).map((c) => c.name)).not.toContain(LOGIN_COOKIE)

    // The same live session, carried by a write from another origin (E-74 §2.11).
    const forged = await fetch(`${BASE}/api/scan`, {
      method: 'POST',
      headers: {
        Cookie: `${SID_COOKIE}=${cookie?.value ?? ''}`,
        Origin: 'http://evil.example',
        'Content-Type': 'application/json',
      },
      body: '{"full":false}',
    })
    const forgedBody = (await forged.json()) as { error?: { detail?: { reason?: string } } }
    expect(`${String(forged.status)} ${forgedBody.error?.detail?.reason ?? '-'}`, 'cross_origin with a session').toBe(
      '403 cross_origin',
    )

    const status = await apiGet<{
      mode: string
      authenticated: boolean
      user?: { sub: string; is_admin: boolean }
      end_session_available: boolean
    }>(page, '/api/auth/status')
    expect(status).toMatchObject({
      mode: 'oidc',
      authenticated: true,
      user: { sub: SUB.alice, is_admin: true },
      end_session_available: true,
    })
  })

  test('(b) progress is per user; the cover is shared', async ({ page, browser }) => {
    await signIn(page, 'alice')
    const { cloverSid, cloverBook } = await facts(page)

    const write = waitForProgressWrite(page, cloverBook)
    await openViewerDirect(page, cloverSid, cloverBook, 3)
    await write
    await expect.poll(async () => (await book(page, cloverBook)).progress?.last_page).toBe(3)
    const cover = await api(page, 'PUT', `/api/books/${cloverBook}/cover`, { page: 2, x: 0, y: 0, w: 0.5, h: 0.5 })
    expect(cover.status, 'PUT …/cover is open to every allowed user (E-74 §2.10)').toBe(200)
    const aliceBook = await book(page, cloverBook)
    expect(aliceBook.cover, 'the chosen cover took').toMatchObject({ page: 2 })

    const bob = await otherUser(browser, 'bob')
    const bobBook = await book(bob.page, cloverBook)
    expect(bobBook.progress, "alice's progress must not reach bob (E-74 §2.13)").toBeNull()
    const cont = await apiGet<{ items: unknown[] }>(bob.page, '/api/continue')
    expect(cont.items, "bob's 이어보기 is empty").toEqual([])
    expect(bobBook.cover, 'the cover is shared data').toEqual(aliceBook.cover)
    expect(bobBook.cover_cv).toBe(aliceBook.cover_cv)

    const bobWrite = await api(bob.page, 'PUT', `/api/books/${cloverBook}/progress`, { page: 1 })
    expect(bobWrite.status, "bob's own progress write").toBe(200)
    expect((await book(bob.page, cloverBook)).progress?.last_page).toBe(1)
    expect((await book(page, cloverBook)).progress?.last_page, "bob's write leaves alice's row alone").toBe(3)
    await bob.context.close()
  })

  test('(c) a sub outside allowed_subs gets the 403 page and no session', async ({ page, context }) => {
    declareSignInPage(page)
    expectConsoleError(page, /status of 403/, 'the refusal page answers 403')
    await page.goto('/')
    await page.getByRole('link', { name: 'uni-auth로 로그인' }).click()
    const refused = page.waitForResponse((r) => r.url().includes('/api/auth/oidc/callback'))
    await chooseUser(page, 'mallory')
    expect((await refused).status(), 'E-74 §2.6 step 7').toBe(403)
    await expect(page.getByText('이 계정은 이 서재에 들어올 수 없습니다', { exact: false })).toBeVisible()
    await expect(page.locator('code')).toHaveText(SUB.mallory)
    expect((await context.cookies()).map((c) => c.name)).not.toContain(SID_COOKIE)
    const status = await apiGet<{ authenticated: boolean }>(page, '/api/auth/status')
    expect(status.authenticated).toBe(false)
  })

  test('(d) a non-admin sees no admin controls and is refused admin_only', async ({ page, browser }) => {
    await signIn(page, 'alice')
    const { cloverSid } = await facts(page)
    const bob = await otherUser(browser, 'bob')

    for (const [who, p, admin] of [
      ['alice', page, true],
      ['bob', bob.page, false],
    ] as const) {
      const n = admin ? 1 : 0
      await p.goto(`/series/${cloverSid}`)
      await expect(p.getByRole('heading', { name: SERIES.clover })).toBeVisible()
      await expect(p.getByRole('button', { name: '이 시리즈 재스캔' }), who).toHaveCount(n)
      await openSettings(p)
      const dialog = p.getByRole('dialog', { name: '설정' })
      await expect(dialog.getByTestId('account-panel'), who).toContainText(admin ? '관리자' : '로그인됨')
      await expect(dialog.getByTestId('account-panel'), `${who}: no id until asked for (MB-6)`).not.toContainText(SUB[admin ? 'alice' : 'bob'].slice(0, 8))
      if (!admin) await expect(dialog.getByTestId('account-panel')).not.toContainText('관리자')
      await expect(dialog.getByRole('heading', { name: '스캔 로그' }), who).toHaveCount(n)
      await expect(dialog.getByRole('button', { name: '전체 삭제' }), who).toHaveCount(n)
      await expect(dialog.getByTestId('root-row-mangga').getByRole('button', { name: '재스캔' }), who).toHaveCount(n)
      const roots = await apiGet<{ items: { path: string }[] }>(p, '/api/roots')
      expect(roots.items.length, `${who}: GET /api/roots lists the root`).toBe(1)
      expect(roots.items[0]?.path !== '', `${who}: Root.path is admin information (E-74 §2.10)`).toBe(admin)
    }

    for (const [method, url] of [
      ['POST', '/api/scan'],
      ['POST', `/api/series/${cloverSid}/rescan`],
      ['DELETE', '/api/cache'],
      ['GET', '/api/scan/log'],
    ] as const) {
      const result = await api(bob.page, method, url, url === '/api/scan' ? { full: false } : undefined)
      expect(reasonOf(result), `${method} ${url}`).toBe('403 admin_only')
    }
    await bob.context.close()
  })

  test('(e) an admin write after 15 minutes asks to sign in again and goes on', async ({ page, context }) => {
    expectConsoleError(page, /status of 403/, 'the refused rescan is the subject of this test')
    await signIn(page, 'alice')
    const { cloverSid } = await facts(page)
    const seriesPath = `/series/${cloverSid}`
    await page.goto(seriesPath)
    const rescan = page.getByRole('button', { name: '이 시리즈 재스캔' })
    const rescanResponse = () =>
      page.waitForResponse((r) => r.url().endsWith(`/api/series/${cloverSid}/rescan`) && r.request().method() === 'POST')
    const dialog = page.getByRole('dialog', { name: '다시 로그인' })

    // A first sign-in never counts as a re-authentication (E-74 §2.9).
    let answer = rescanResponse()
    await rescan.click()
    expect((await answer).status()).toBe(403)
    await expect(dialog).toBeVisible()

    const before = (await fakeEvents()).length
    await dialog.getByRole('button', { name: '다시 로그인' }).click()
    await chooseUser(page, 'alice')
    await page.waitForURL((url) => url.pathname === seriesPath)
    expect((await fakeEvents()).slice(before)[0], 'reauth sends prompt=login').toEqual({
      endpoint: 'authorize',
      prompt: 'login',
      outcome: 'page',
    })

    answer = rescanResponse()
    await rescan.click()
    expect((await answer).ok(), 'right after the re-authentication the admin write goes through').toBe(true)

    const hash = await sessionHash(context)
    setReauthAgo(hash, 14)
    await expect(rescan).toBeEnabled({ timeout: 30_000 })
    answer = rescanResponse()
    await rescan.click()
    expect((await answer).ok(), '14 minutes after reauth the admin write goes through').toBe(true)

    setReauthAgo(hash, 16)
    await expect(rescan).toBeEnabled({ timeout: 30_000 })
    answer = rescanResponse()
    await rescan.click()
    const refused = await answer
    const body = (await refused.json()) as { error?: { detail?: { reason?: string } } }
    expect(`${String(refused.status())} ${body.error?.detail?.reason ?? '-'}`, 'after 16 minutes').toBe(
      '403 reauth_required',
    )
    await expect(dialog).toBeVisible()
  })

  test('(f) an expired session re-authorizes by itself; a reasonless 401 shows the sign-in page', async ({
    page,
    context,
    browser,
  }) => {
    await signIn(page, 'alice')
    const { wheelSid } = await facts(page)
    await page.goto('/')
    await expect(seriesTile(page, WHEEL)).toBeVisible()

    const oldHash = await sessionHash(context)
    expect(
      authDb("UPDATE oidc_sessions SET expires_at = CAST(strftime('%s','now') AS INTEGER) - 1 WHERE id_hash = ?", oldHash),
    ).toBe(1)
    const before = (await fakeEvents()).length
    await seriesTile(page, WHEEL).click()
    await page.waitForURL((url) => url.pathname === `/series/${wheelSid}` && !url.search.includes('code='))
    await expect(page.getByRole('heading', { name: WHEEL })).toBeVisible()
    expect(
      (await fakeEvents()).slice(before),
      'session_expired → start → prompt=none, answered without the sign-in page (E-74 §2.7)',
    ).toEqual([{ endpoint: 'authorize', prompt: 'none', outcome: 'code', sub: SUB.alice }])
    expect(await sessionHash(context), 'the re-authorization rotates the session id').not.toBe(oldHash)
    expect(authDb('DELETE FROM oidc_sessions WHERE id_hash = ?', oldHash), 'the expired row was replaced').toBe(0)

    // A logout from another tab leaves this page with a session that answers 401 without a reason.
    const bob = await otherUser(browser, 'bob')
    await bob.page.goto('/')
    await expect(seriesTile(bob.page, WHEEL)).toBeVisible()
    const out = await api(bob.page, 'POST', '/api/auth/logout')
    expect(out.status).toBe(204)
    const quiet = (await fakeEvents()).length
    expect(reasonOf(await api(bob.page, 'GET', `/api/series/${wheelSid}`)), 'the logged-out session: 401, no reason').toBe(
      '401 -',
    )
    await seriesTile(bob.page, WHEEL).click()
    await expect(bob.page.getByText('계속하려면 로그인하세요.')).toBeVisible()
    expect(new URL(bob.page.url()).pathname, 'a reasonless 401 sends the page to base_path/').toBe('/')
    expect((await fakeEvents()).length, 'and nothing went to uni-auth on its own').toBe(quiet)
    await bob.context.close()
  })

  test('(g) the two logouts', async ({ page, context, browser }) => {
    await signIn(page, 'alice')
    await openSettings(page)
    await page.getByTestId('account-panel').getByRole('button', { name: '로그아웃', exact: true }).click()
    await expect(page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
    const status = await apiGet<{ authenticated: boolean }>(page, '/api/auth/status')
    expect(status.authenticated, 'the local logout ends this session').toBe(false)
    const cookie = await sidCookie(context)
    const left = (cookie?.expires ?? 0) - Date.now() / 1000
    expect(left, 'the cookie stays 10 minutes for 모든 서비스에서 로그아웃').toBeLessThan(660)
    expect(left).toBeGreaterThan(540)

    const before = (await fakeEvents()).length
    await page.getByRole('button', { name: '모든 서비스에서 로그아웃' }).click()
    await expect(page.getByText('uni-auth에서 로그아웃했습니다.')).toBeVisible()
    expect((await fakeEvents()).slice(before), 'end_session carries the session id_token').toEqual([
      { endpoint: 'end_session', outcome: 'logged_out', sub: SUB.alice, id_token_hint: true },
    ])
    expect((await context.cookies()).map((c) => c.name)).not.toContain(SID_COOKIE)

    // uni-auth's own session is gone too: signing in again shows its page.
    await page.goto('/')
    await page.getByRole('link', { name: 'uni-auth로 로그인' }).click()
    await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()

    // And straight from the SPA.
    const bob = await otherUser(browser, 'bob')
    await openSettings(bob.page)
    const bobBefore = (await fakeEvents()).length
    await bob.page.getByTestId('account-panel').getByRole('button', { name: '모든 서비스에서 로그아웃' }).click()
    await expect(bob.page.getByText('uni-auth에서 로그아웃했습니다.')).toBeVisible()
    expect((await fakeEvents()).slice(bobBefore)).toEqual([
      { endpoint: 'end_session', outcome: 'logged_out', sub: SUB.bob, id_token_hint: true },
    ])
    expect((await bob.context.cookies()).map((c) => c.name)).not.toContain(SID_COOKIE)
    await bob.context.close()
  })
  test('(h) E-79: an admin adds and removes a member without a restart', async ({ page, browser }) => {
    await signIn(page, 'alice')
    const hash = await sessionHash(page.context())
    setReauthAgo(hash, 1)
    await openSettings(page)
    const panel = page.getByRole('dialog', { name: '설정' }).getByTestId('members-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByText(/설정 파일/).first()).toBeVisible()

    // mallory is refused before the add (see also (c)) ...
    const m = await browser.newContext({ baseURL: BASE })
    const mp = await m.newPage()
    expectConsoleError(mp, /status of (401|403)/, 'the refusal and sign-in pages answer 401/403')
    await mp.goto('/')
    await mp.getByRole('link', { name: 'uni-auth로 로그인' }).click()
    await chooseUser(mp, 'mallory')
    await expect(mp.locator('code')).toHaveText(SUB.mallory)

    // ... the admin adds the sub in the app ...
    await panel.getByLabel('사용자 ID').fill(SUB.mallory)
    await panel.getByLabel('메모').fill('e2e')
    await panel.getByRole('button', { name: '추가' }).click()
    await expect(panel.getByRole('list', { name: '회원 목록' }).getByText('e2e')).toBeVisible()

    // ... and the same sub gets in, no restart.
    await mp.goto('/')
    // uni-auth remembers mallory from the first sign-in, so there is no picker this time.
    await mp.getByRole('link', { name: 'uni-auth로 로그인' }).click()
    await mp.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
    await expect(seriesTile(mp, WHEEL)).toBeVisible()

    // Removal: the live session is refused on its next request, and sees its own sub.
    await panel.getByRole('button', { name: '제거' }).click()
    await panel.getByRole('button', { name: '제거 확인' }).click()
    await expect(panel.getByRole('list', { name: '회원 목록' }).getByText('e2e')).toHaveCount(0)
    // The first request after the removal is the refusal; it also deletes the session row, so a second one would just sign in.
    await mp.goto('/')
    await expect(mp.locator('code')).toHaveText(SUB.mallory)
    await m.close()
  })

  test('(i) the logout entry is one click from the library and two from the viewer; the 로그아웃됨 page signs in again', async ({
    page,
    context,
  }) => {
    await signIn(page, 'alice')
    const { cloverSid, cloverBook } = await facts(page)
    const nav = libraryHeader(page)
    await expect(nav.getByRole('button', { name: '로그아웃', exact: true }), 'visible in the library, no scrolling').toBeVisible()

    await openViewerDirect(page, cloverSid, cloverBook, 1)
    await wakeChrome(page)
    await viewerTopBar(page).getByRole('button', { name: '라이브러리', exact: true }).click()
    const logout = nav.getByRole('button', { name: '로그아웃', exact: true })
    await expect(logout, 'two clicks from the viewer: 라이브러리, then 로그아웃').toBeVisible()
    const sid = await sidCookie(context)
    await logout.click()

    await expect(page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
    expect(new URL(page.url()).pathname, 'the page that answers the logout POST').toBe('/api/auth/logout')
    const replay = await fetch(`${BASE}/api/series`, { headers: { Cookie: `${SID_COOKIE}=${sid?.value ?? ''}` } })
    expect(replay.status, 'the old session cookie is dead').toBe(401)

    const login = page.getByRole('link', { name: '다시 로그인' })
    expect(await login.getAttribute('href'), 'no return parameter: not an open redirect').toBe('/api/auth/oidc/start')
    await login.click()
    await page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
    await expect(nav).toBeVisible()
  })

  test('(j) a 400px touch viewer shows the logout after one tap on the page, and one more signs out', async ({
    page,
    browser,
  }) => {
    await signIn(page, 'alice')
    const { cloverSid, cloverBook } = await facts(page)
    const context = await browser.newContext({
      baseURL: BASE,
      viewport: { width: 400, height: 860 },
      hasTouch: true,
      isMobile: true,
    })
    const phone = await context.newPage()
    await signIn(phone, 'alice')
    await openViewerDirect(phone, cloverSid, cloverBook, 1)
    const bar = viewerTopBar(phone)
    await expect(bar).toHaveAttribute('data-visible', 'false')
    const box = await phone.locator('[data-role="viewer"]').first().boundingBox()
    expect(box, 'the viewer is laid out').not.toBeNull()
    await phone.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
    const logout = bar.getByRole('button', { name: '로그아웃', exact: true })
    await expect(logout, 'one tap on the page wakes the bar, and the logout is in it').toBeVisible()
    await logout.tap()
    await expect(phone.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
    await context.close()
  })

  test('(k) logging out from the viewer keeps the page just turned to', async ({ browser }) => {
    const bob = await otherUser(browser, 'bob')
    const { cloverSid, cloverBook } = await facts(bob.page)
    const first = waitForProgressWrite(bob.page, cloverBook)
    await openViewerDirect(bob.page, cloverSid, cloverBook, 1)
    await first
    await bob.page.keyboard.press('ArrowRight')
    await wakeChrome(bob.page)
    await viewerTopBar(bob.page).getByRole('button', { name: '로그아웃', exact: true }).click()
    await expect(bob.page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
    await bob.page.getByRole('link', { name: '다시 로그인' }).click()
    await bob.page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
    expect((await book(bob.page, cloverBook)).progress?.last_page, 'the page turned to before the logout').toBe(2)
    await bob.context.close()
  })

  // The wait runs out (30 s) with the write still held and nobody touching
  // anything: the notice and 저장 없이 로그아웃 are on screen and under the
  // pointer, the top bar's auto-hide notwithstanding.
  const HELD = [
    { name: '400px touch, one tap', touch: true, fullscreen: false, finish: 'leave' },
    { name: '1440px fullscreen, one click', touch: false, fullscreen: true, finish: 'leave' },
    { name: '1440px, one click', touch: false, fullscreen: false, finish: 'leave' },
    { name: '1440px, untouched for 60 s, then the write lands', touch: false, fullscreen: false, finish: 'land' },
  ] as const
  for (const c of HELD) {
    test(`(l) a held page write past the limit: ${c.name}`, async ({ browser }) => {
      test.setTimeout(150_000)
      const base = await otherUser(browser, 'bob')
      const { cloverSid, cloverBook } = await facts(base.page)
      await base.context.close()
      const context = await browser.newContext({
        baseURL: BASE,
        ...(c.touch ? { viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true } : {}),
      })
      const page = await context.newPage()
      await signIn(page, 'bob')
      const first = waitForProgressWrite(page, cloverBook)
      await openViewerDirect(page, cloverSid, cloverBook, 1)
      await first

      let logoutPosts = 0
      page.on('request', (r) => {
        if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/auth/logout') logoutPosts += 1
      })
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => (release = resolve))
      await page.route(`**/api/books/${cloverBook}/progress`, async (route) => {
        await gate
        await route.continue().catch(() => undefined)
      })
      if (c.fullscreen) await page.keyboard.press('f')
      await page.keyboard.press('ArrowRight')
      const bar = viewerTopBar(page)
      const box = await viewer(page).boundingBox()
      const centre = { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 }
      if (c.touch) await page.touchscreen.tap(centre.x, centre.y)
      else await wakeChrome(page)
      const logout = bar.getByRole('button', { name: '로그아웃', exact: true })
      await expect(logout).toBeVisible()
      const before = await accountSpot(bar)
      if (c.touch) await logout.tap()
      else await logout.click()
      await expect(bar.getByRole('button', { name: '저장 중…' })).toHaveAttribute('aria-disabled', 'true')
      expect(await accountSpot(bar), '저장 중…: the account and the bar are where they were').toEqual(before)
      expect(await missedControls(bar), '저장 중…: the drawn controls of the bar take a press at their centre').toEqual([])
      // Off the bar, so no pointer rests on it to hold it up.
      if (!c.touch) await page.mouse.move(centre.x, centre.y)

      const leave = bar.getByRole('button', { name: '저장 없이 로그아웃' })
      await expect(leave, 'the wait ran out').toBeAttached({ timeout: 45_000 })
      // Two more auto-hide deadlines (2.6 s each) with no input.
      await page.waitForTimeout(6_000)
      const screen = async () =>
        page.evaluate(() => {
          const button = [...document.querySelectorAll('button')].find(
            (b) => b.getAttribute('aria-label') === '저장 없이 로그아웃',
          )
          const r = button?.getBoundingClientRect()
          const hit = r === undefined ? null : document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return {
            fullscreen: document.fullscreenElement !== null,
            leaveHit: button !== undefined && hit !== null && button.contains(hit),
          }
        })
      await expect(bar).toHaveAttribute('data-visible', 'true')
      await expect(bar).not.toHaveAttribute('inert')
      await expect(page.getByText('읽은 위치 저장이 아직 끝나지 않았습니다.', { exact: false })).toBeVisible()
      await expect(leave).toBeVisible()
      if (c.touch) await page.screenshot({ path: shotPath('mb6-held-400-viewer.png') })
      expect(await missedControls(bar), '저장 없이 로그아웃: the drawn controls of the bar take a press at their centre').toEqual([])
      expect(await accountSpot(bar), '저장 없이 로그아웃: the account and the bar are where they were').toEqual(before)
      expect(await screen(), 'the button centre is what a tap or click lands on').toEqual({
        fullscreen: c.fullscreen,
        leaveHit: true,
      })
      expect(logoutPosts, 'no logout without the reader choosing').toBe(0)
      expect(await page.getByRole('button', { name: '계속 기다리기' }).count(), 'the approved design has no wait button').toBe(0)

      let expectedPage: number
      if (c.finish === 'leave') {
        if (c.touch) await leave.tap()
        else await leave.click()
        await expect(page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
        expect(logoutPosts, 'one tap or click, one POST').toBe(1)
        expectedPage = 1
      } else {
        await page.waitForTimeout(60_000 - 30_000 - 6_000)
        expect(logoutPosts, 'still nothing at 60 s').toBe(0)
        await expect(leave).toBeVisible()
        release()
        await expect(page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible({
          timeout: 15_000,
        })
        expect(logoutPosts, 'the write landing logs out, once').toBe(1)
        expectedPage = 2
      }
      release()
      await page.getByRole('link', { name: '다시 로그인' }).click()
      await page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
      expect((await book(page, cloverBook)).progress?.last_page).toBe(expectedPage)
      await context.close()
    })
  }

  /**
   * Alice (an admin, re-authenticated just now) on the series page with its
   * 이 시리즈 재스캔 POST sent and held: a mutation that is not a page write and
   * never ends while the test looks.
   */
  async function startHeldRescan(page: Page, context: BrowserContext, sid: string): Promise<void> {
    await signIn(page, 'alice')
    setReauthAgo(await sessionHash(context), 0)
    await page.route(`**/api/series/${sid}/rescan`, () => new Promise<void>(() => undefined))
    await page.goto(`/series/${sid}`)
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/series/${sid}/rescan`))
    await page.getByRole('button', { name: '이 시리즈 재스캔' }).click()
    await sent
  }

  /**
   * Bob in a fresh context with the page-2 write held: viewer at page 1, one page
   * turn, 라이브러리 (whose unmount sends the write), and the logout in view at
   * the right of the library's top bar (MB-6), on a 400px touch screen too.
   */
  async function heldWriteInLibrary(
    browser: Browser,
    touch: boolean,
    outcome: 'land' | 'fail' = 'land',
    rescanHeld = false,
  ) {
    const base = await otherUser(browser, 'bob')
    const { cloverSid, cloverBook } = await facts(base.page)
    await base.context.close()
    const context = await browser.newContext({
      baseURL: BASE,
      ...(touch ? { viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true } : {}),
    })
    const page = await context.newPage()
    const first = waitForProgressWrite(page, cloverBook)
    if (rescanHeld) {
      await startHeldRescan(page, context, cloverSid)
      await page.getByRole('button', { name: '처음부터 읽기' }).click()
      await expect(viewer(page)).toBeVisible()
      expect(new URL(page.url()).pathname).toBe(`/series/${cloverSid}/books/${cloverBook}`)
    } else {
      await signIn(page, 'bob')
      await openViewerDirect(page, cloverSid, cloverBook, 1)
    }
    await first

    const posts = { logout: 0 }
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/auth/logout') posts.logout += 1
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    await page.route(`**/api/books/${cloverBook}/progress`, async (route) => {
      await gate
      if (outcome === 'fail') await route.fulfill({ status: 500, body: '' }).catch(() => undefined)
      else await route.continue().catch(() => undefined)
    })
    await page.keyboard.press('ArrowRight')
    const sent = page.waitForRequest(
      (r) =>
        r.method() === 'PUT' &&
        r.url().includes(`/api/books/${cloverBook}/progress`) &&
        (r.postDataJSON() as { page: number }).page === 2,
    )
    const bar = viewerTopBar(page)
    if (touch) {
      const box = await viewer(page).boundingBox()
      await page.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
      await bar.getByRole('button', { name: '라이브러리', exact: true }).tap()
    } else {
      await wakeChrome(page)
      await bar.getByRole('button', { name: '라이브러리', exact: true }).click()
    }
    await sent
    await expect(viewer(page)).toHaveCount(0)
    const nav = libraryHeader(page)
    const logout = nav.getByRole('button', { name: '로그아웃', exact: true })
    await expect(logout).toBeVisible()
    const relogin = async (): Promise<number | undefined> => {
      await page.getByRole('link', { name: '다시 로그인' }).click()
      await page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
      return (await book(page, cloverBook)).progress?.last_page
    }
    return { context, page, nav, logout, posts, release, relogin }
  }

  const LOGGED_OUT = '로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.'
  const SIGNED_OUT_PAGE = '계속하려면 로그인하세요.'
  const PENDING_NOTICE = '다른 탭에서 로그아웃하는 중입니다'

  const SIDEBAR_WAIT = [
    { name: '1440px header, the write lands', touch: false, outcome: 'land' },
    { name: '1440px header, the write fails', touch: false, outcome: 'fail' },
    { name: '400px header, the write lands', touch: true, outcome: 'land' },
  ] as const
  for (const c of SIDEBAR_WAIT) {
    test(`(n) the header logout waits for the page write: ${c.name}`, async ({ browser }) => {
      const h = await heldWriteInLibrary(browser, c.touch, c.outcome)
      if (c.touch) await h.logout.tap()
      else await h.logout.click()
      await h.page.waitForTimeout(3_000)
      const held = {
        logoutPosts: h.posts.logout,
        saving: await h.page.evaluate(
          () =>
            [...document.querySelectorAll('button')]
              .find((b) => b.getAttribute('aria-label') === '저장 중…')
              ?.getAttribute('aria-disabled') ?? null,
        ),
      }
      h.release()
      await expect(h.page.getByText(LOGGED_OUT)).toBeVisible({ timeout: 15_000 })
      const after = { logoutPosts: h.posts.logout, lastPage: await h.relogin() }
      expect(
        { held, after },
        'held: 저장 중… and no POST; ended: one POST, and the page the write carried if it landed',
      ).toEqual({
        held: { logoutPosts: 0, saving: 'true' },
        after: { logoutPosts: 1, lastPage: c.outcome === 'land' ? 2 : 1 },
      })
      await h.context.close()
    })
  }

  for (const c of [
    { name: '1440px header, one click', touch: false },
    { name: '400px header, one tap', touch: true },
  ] as const) {
    test(`(o) a held write past the limit from the header: ${c.name}`, async ({ browser }) => {
      test.setTimeout(120_000)
      const h = await heldWriteInLibrary(browser, c.touch)
      if (c.touch) await h.logout.tap()
      else await h.logout.click()
      const leave = h.nav.getByRole('button', { name: '저장 없이 로그아웃' })
      await expect(leave, 'the wait ran out').toBeVisible({ timeout: 45_000 })
      await expect(h.nav.getByText('읽은 위치 저장이 아직 끝나지 않았습니다.', { exact: false })).toBeVisible()
      const hit = await h.page.evaluate(() => {
        const button = [...document.querySelectorAll('button')].find(
          (b) => b.getAttribute('aria-label') === '저장 없이 로그아웃',
        )
        const r = button?.getBoundingClientRect()
        const at = r === undefined ? null : document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return button !== undefined && at !== null && button.contains(at)
      })
      await expect(h.nav.getByTestId('header-account').locator('[data-avatar]'), 'who is signed in stays in view beside the wait').toBeVisible()
      expect(hit, 'the button centre is what a tap or click lands on').toBe(true)
      expect(h.posts.logout, 'no logout without the reader choosing').toBe(0)
      expect(await h.page.getByRole('button', { name: '계속 기다리기' }).count()).toBe(0)
      const dialogs = h.page.locator('[role="dialog"], [role="alertdialog"], dialog[open]')
      expect(await dialogs.count(), 'no dialog: the one button carries it').toBe(0)
      if (c.touch) await leave.tap()
      else await leave.click()
      await expect(h.page.getByText(LOGGED_OUT)).toBeVisible()
      expect(h.posts.logout, 'one tap or click, one POST').toBe(1)
      h.release()
      expect(await h.relogin()).toBe(1)
      await h.context.close()
    })
  }

  // The viewer's logout lives in the viewer, so leaving the viewer drops its
  // wait: no POST follows. The library header's does the same when the route changes.
  for (const c of [
    { name: 'another library route opens (400px, a tap)', touch: true },
    { name: 'another library route opens (1440px)', touch: false },
  ] as const) {
    test(`(p) a header wait is dropped when ${c.name}`, async ({ browser }) => {
      const h = await heldWriteInLibrary(browser, c.touch)
      if (c.touch) await h.logout.tap()
      else await h.logout.click()
      await expect(h.nav.getByRole('button', { name: '저장 중…' })).toBeVisible()
      if (c.touch) await seriesTile(h.page, SERIES.clover).tap()
      else await seriesTile(h.page, SERIES.clover).click()
      await h.page.waitForURL((url) => url.pathname.startsWith('/series/'))
      await expect(h.nav.getByRole('button', { name: '로그아웃', exact: true })).toBeVisible()
      h.release()
      await h.page.waitForTimeout(3_000)
      expect(h.posts.logout, 'no logout the reader did not ask for again').toBe(0)
      expect((await api(h.page, 'GET', '/api/series?limit=1')).status, 'still signed in').toBe(200)
      await h.context.close()
    })
  }

  // Only a page write holds the logout: the wait is for the session that write
  // needs, and nothing else the reader started is lost by signing out.
  test('(q) a held rescan does not hold the header logout', async ({ browser }) => {
    const base = await otherUser(browser, 'alice')
    const { cloverSid } = await facts(base.page)
    await base.context.close()
    const context = await browser.newContext({ baseURL: BASE })
    const page = await context.newPage()
    let logoutPosts = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/auth/logout') logoutPosts += 1
    })
    await startHeldRescan(page, context, cloverSid)
    // Every label the button shows from before the click to the logout page,
    // reported from inside the library: a 저장 중… lasting only until the POST
    // is answered is still on screen for that long.
    const labels = new Set<string>()
    page.on('console', (m) => {
      const label = /^logout-label:(.*)$/.exec(m.text())?.[1]
      if (label !== undefined) labels.add(label)
    })
    await page.evaluate(() => {
      const report = (): void => {
        for (const b of document.querySelectorAll('header [data-testid="header-account"] form button')) {
          console.log(`logout-label:${b.getAttribute('aria-label') ?? ''}`)
        }
      }
      new MutationObserver(report).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-label'],
      })
      report()
    })
    const nav = libraryHeader(page)
    await nav.getByRole('button', { name: '로그아웃', exact: true }).click()
    const outcome = await page
      .getByText(LOGGED_OUT)
      .waitFor({ timeout: 5_000 })
      .then(() => 'logged out')
      .catch(() => 'still on the shell')
    expect(
      { labels: [...labels], outcome, logoutPosts },
      'one click posts with the rescan still held, and nothing says 저장 중…',
    ).toEqual({ labels: ['로그아웃'], outcome: 'logged out', logoutPosts: 1 })
    await context.close()
  })

  test('(r) with a rescan held too, the page write landing is what logs out', async ({ browser }) => {
    const h = await heldWriteInLibrary(browser, false, 'land', true)
    await h.logout.click()
    await expect(h.nav.getByRole('button', { name: '저장 중…' })).toHaveAttribute('aria-disabled', 'true')
    expect(h.posts.logout, 'nothing while the page write is held').toBe(0)
    h.release()
    const outcome = await h.page
      .getByText(LOGGED_OUT)
      .waitFor({ timeout: 10_000 })
      .then(() => 'logged out')
      .catch(() => 'still waiting')
    expect({ outcome, logoutPosts: h.posts.logout }, 'the rescan is still held').toEqual({
      outcome: 'logged out',
      logoutPosts: 1,
    })
    expect(await h.relogin(), 'the page write landed').toBe(2)
    await h.context.close()
  })

  for (const [key, width] of [
    ['Space', 1440],
    ['Enter', 1440],
    ['Space', 400],
    ['Enter', 400],
  ] as const) {
  test(`(m) ${key} on the focused logout at the right of the viewer's bar signs out and does not turn the page: ${String(width)}px`, async ({ browser }) => {
    const bob = { context: await browser.newContext({ baseURL: BASE, viewport: { width, height: 860 } }) }
    const page = await bob.context.newPage()
    await signIn(page, 'bob')
    const { cloverSid, cloverBook } = await facts(page)
    const first = waitForProgressWrite(page, cloverBook)
    await openViewerDirect(page, cloverSid, cloverBook, 1)
    await first
    const second = waitForProgressWrite(page, cloverBook)
    await page.keyboard.press('ArrowRight')
    await second

    const writes: number[] = []
    page.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().includes(`/api/books/${cloverBook}/progress`)) {
        writes.push((r.postDataJSON() as { page: number }).page)
      }
    })
    let logoutPosts = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/auth/logout') logoutPosts += 1
    })
    await page.keyboard.press('h')
    const focusedName = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null)
    for (let i = 0; i < 20 && (await focusedName()) !== '로그아웃'; i += 1) await page.keyboard.press('Tab')
    expect(await focusedName(), 'Tab reaches the logout').toBe('로그아웃')
    await expect(page.locator('[data-role="page-counter"]')).toHaveText(/^2 \//)
    const bar = viewerTopBar(page)
    const right = await page.evaluate(() => {
      const bar = document.querySelector('[data-role="viewer-top-bar"]')?.getBoundingClientRect()
      const area = [...document.querySelectorAll('[data-role="viewer-top-bar"] [data-testid="header-account"]')]
      const r = area[0]?.getBoundingClientRect()
      return { one: area.length, atRight: bar !== undefined && r !== undefined && bar.right - r.right <= 24 }
    })
    expect(right, 'one account area, at the right end of the viewer’s bar').toEqual({ one: 1, atRight: true })
    expect(await bar.getByRole('button', { name: '로그아웃', exact: true }).count()).toBe(1)
    expect(await page.getByRole('button', { name: '로그아웃', exact: true }).count(), 'one logout on screen').toBe(1)
    await page.keyboard.press(key)
    await expect(page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
    expect(logoutPosts, `${key} is the button’s: one POST`).toBe(1)
    expect(writes.filter((p) => p > 2), 'no page turn, so no write past page 2').toEqual([])
    await page.getByRole('link', { name: '다시 로그인' }).click()
    await page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
    expect((await book(page, cloverBook)).progress?.last_page, 'still page 2').toBe(2)
    await bob.context.close()
  })
  }

  /**
   * What MB-2 adds must not trip the page's own guards: no CSP or Trusted Types
   * report, no uncaught error, and no request to any origin but this server and
   * its uni-auth (the default picture is drawn, not fetched).
   */
  function guard(page: Page): { faults: string[]; foreign: string[] } {
    const faults: string[] = []
    const foreign: string[] = []
    const allowed = new Set([new URL(BASE).origin, new URL(ISSUER).origin])
    page.on('console', (m) => {
      if (/Content Security Policy|Trusted ?Type|TrustedHTML|TrustedScript/i.test(m.text())) faults.push(m.text())
    })
    page.on('pageerror', (e) => faults.push(e.message))
    page.on('request', (r) => {
      const origin = new URL(r.url()).origin
      if (origin.startsWith('http') && !allowed.has(origin)) foreign.push(r.url())
    })
    return { faults, foreign }
  }

  async function signedInContext(browser: Browser, user: User, extra: Parameters<Browser['newContext']>[0] = {}) {
    const context = await browser.newContext({ baseURL: BASE, ...extra })
    const page = await context.newPage()
    const seen = guard(page)
    await signIn(page, user)
    return { context, page, seen }
  }

  function memberRow(page: Page, sub: string) {
    return page
      .getByRole('dialog', { name: '설정' })
      .getByRole('list', { name: '회원 목록' })
      .getByRole('listitem')
      .filter({ hasText: `${sub.slice(0, 8)}…` })
  }

  const DESKTOP = {} as const
  const TOUCH = { viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true } as const

  test('(s) every member row opens the whole id by keyboard and by touch, and copies it', async ({ browser }) => {
    for (const [name, opts] of [
      ['1440px, keyboard', DESKTOP],
      ['400px, touch', TOUCH],
    ] as const) {
      const a = await signedInContext(browser, 'alice', {
        ...opts,
        permissions: ['clipboard-read', 'clipboard-write'],
      })
      await openSettings(a.page)
      const row = memberRow(a.page, SUB.bob)
      await expect(row.locator('[data-avatar]'), name).toHaveCount(1)
      const toggle = row.getByRole('button', { name: /전체 보기/ })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      if (name.includes('touch')) await toggle.tap()
      else {
        await toggle.focus()
        await a.page.keyboard.press('Enter')
      }
      await expect(toggle, name).toHaveAttribute('aria-expanded', 'true')
      expect(await row.locator('code').textContent(), `${name}: the whole id, to the character`).toBe(SUB.bob)
      const copy = row.getByRole('button', { name: /복사/ })
      if (name.includes('touch')) await copy.tap()
      else await copy.click()
      await expect(row.getByRole('status')).toHaveText('복사했습니다')
      expect(await a.page.evaluate(() => navigator.clipboard.readText()), name).toBe(SUB.bob)
      expect(a.seen, name).toEqual({ faults: [], foreign: [] })
      await a.context.close()
    }
  })

  test('(s2) with no clipboard the copy opens the whole id to select, and nothing breaks', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE })
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined, configurable: true })
    })
    const page = await context.newPage()
    const seen = guard(page)
    await signIn(page, 'alice')
    await openSettings(page)
    const row = memberRow(page, SUB.bob)
    await row.getByRole('button', { name: /복사/ }).click()
    await expect(row.getByRole('status')).toHaveText('아래 ID를 선택해 복사하세요')
    await expect(row.getByRole('button', { name: /전체 보기/ })).toHaveAttribute('aria-expanded', 'true')
    expect(await row.locator('code').textContent()).toBe(SUB.bob)
    expect(seen).toEqual({ faults: [], foreign: [] })
    await context.close()
  })

  test('(t) the add form says what is wrong before sending, and sends what the server reads', async ({ browser }) => {
    const a = await signedInContext(browser, 'alice')
    setReauthAgo(await sessionHash(a.context), 1)
    let posts = 0
    a.page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/members') posts += 1
    })
    await openSettings(a.page)
    const panel = a.page.getByRole('dialog', { name: '설정' }).getByTestId('members-panel')
    await expect(panel.getByTestId('member-guide')).toContainText('들어올 수 없습니다')
    const id = panel.getByLabel('사용자 ID')
    const note = panel.getByLabel('메모')

    await note.fill('누나')
    await note.press('Enter')
    const alert = panel.getByRole('alert')
    await expect(alert).toContainText('사용자 ID를 입력하세요')
    expect(await id.getAttribute('aria-describedby')).toContain(await alert.getAttribute('id'))
    expect(await id.evaluate((el) => (el as HTMLInputElement).validationMessage), 'no browser bubble').toBe('')

    for (const [sub, memo, words] of [
      ['abc/def', '', '영문·숫자와 - _ . :'],
      ['a'.repeat(129), '', '128자 이하'],
      ['abc', 'x'.repeat(41), '40자 이하'],
    ] as const) {
      await id.fill(sub)
      await note.fill(memo)
      await panel.getByRole('button', { name: '추가' }).click()
      await expect(panel.getByRole('alert'), sub.slice(0, 10)).toContainText(words)
    }
    expect(posts, 'nothing refused reached the server').toBe(0)

    await id.fill(`  ${SUB.mallory}\t `)
    await note.fill(' mb2 ')
    await panel.getByRole('button', { name: '추가' }).click()
    const row = memberRow(a.page, SUB.mallory)
    await expect(row).toContainText('mb2')
    await expect(id).toHaveValue('')
    expect(posts).toBe(1)
    await row.getByRole('button', { name: /전체 보기/ }).click()
    expect(await row.locator('code').textContent(), 'trimmed on the way').toBe(SUB.mallory)
    await expect(row).toContainText('앱에서 추가')
    await expect(row).toContainText(`추가한 사람 ${SUB.alice.slice(0, 8)}…`)
    await row.getByRole('button', { name: '제거' }).click()
    await row.getByRole('button', { name: '제거 확인' }).click()
    await expect(row).toHaveCount(0)
    expect(a.seen).toEqual({ faults: [], foreign: [] })
    await a.context.close()
  })

  test('(u) the 403 page selects the whole id in one click and says who adds it', async ({ page }) => {
    declareSignInPage(page)
    expectConsoleError(page, /status of 403/, 'the refusal page answers 403')
    await page.goto('/')
    await page.getByRole('link', { name: 'uni-auth로 로그인' }).click()
    await chooseUser(page, 'mallory')
    await expect(page.getByText('관리자가 설정의 ‘회원’에 추가하면', { exact: false })).toBeVisible()
    await page.locator('code').click()
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(SUB.mallory)
    expect(await page.content(), 'only the sub of this callback').not.toContain(SUB.alice)
    expect(await page.content()).not.toContain(SUB.bob)
    await expect(page.getByTestId('header-account')).toHaveCount(0)
  })

  test('(v) who is signed in and the one logout sit at the right of the top bar, never in the navigation: 1440, 900, 400 (MB-6)', async ({
    browser,
  }) => {
    for (const [user, opts, where] of [
      ['alice', DESKTOP, '1440px'],
      ['bob', { viewport: { width: 900, height: 860 } }, '900px rail'],
      ['bob', TOUCH, '400px'],
    ] as const) {
      const u = await signedInContext(browser, user, opts)
      const header = libraryHeader(u.page)
      const area = header.getByTestId('header-account')
      await expect(area, where).toBeVisible()
      await expect(area.locator('[data-avatar]')).toHaveCount(1)
      await expect(area.getByTestId('self-name'), `${where}: collection off — 로그인됨, not the id`).toHaveText('로그인됨')
      const logout = area.getByRole('button', { name: '로그아웃', exact: true })
      expect(await u.page.getByRole('button', { name: '로그아웃', exact: true }).count(), `${where}: one logout on screen`).toBe(1)
      await headerHolds(u.page, header, where)
      await noSubIn(area, SUB[user], where)
      if (where !== '1440px') {
        await u.page.getByRole('button', { name: '라이브러리 탐색 열기' }).click()
        const drawer = u.page.getByRole('dialog', { name: '라이브러리 탐색' })
        await expect(drawer).toBeVisible()
        await expect(drawer.getByRole('button', { name: '로그아웃' }), `${where}: none in the drawer`).toHaveCount(0)
        await expect(drawer.locator('[data-avatar]')).toHaveCount(0)
        await u.page.keyboard.press('Escape')
      }
      for (const nav of await u.page.locator('nav[aria-label="라이브러리 탐색"]').all()) {
        await expect(nav.getByRole('button', { name: '로그아웃' }), `${where}: none in the sidebar or rail`).toHaveCount(0)
        await expect(nav.locator('[data-avatar]')).toHaveCount(0)
      }
      if (user === 'bob') {
        expect((await api(u.page, 'GET', '/api/members')).status, 'a member is still refused the list').toBe(403)
      }
      if (where === '400px') await logout.tap()
      else await logout.click()
      await expect(u.page.getByText('로그아웃했습니다. 다른 서비스에는 계속 로그인되어 있습니다.')).toBeVisible()
      await expect(u.page.getByTestId('header-account'), `${where}: gone after logging out`).toHaveCount(0)
      expect(await u.page.content()).not.toContain(SUB[user])
      expect(u.seen, where).toEqual({ faults: [], foreign: [] })
      await u.context.close()
    }
  })

  test('(v2) 설정 › 계정 opens without the id, and shows it and its copy only after 사용자 ID 보기 (MB-6)', async ({ browser }) => {
    for (const [opts, where] of [
      [DESKTOP, '1440px'],
      [TOUCH, '400px'],
    ] as const) {
      const u = await signedInContext(browser, 'bob', opts)
      await openSettings(u.page)
      const account = u.page.getByRole('dialog', { name: '설정' }).getByTestId('account-panel')
      await expect(account.getByTestId('account-name')).toHaveText('로그인됨')
      await noSubIn(account, SUB.bob, `${where}, first opened`)
      const tree = JSON.stringify(await account.ariaSnapshot())
      expect(tree, `${where}: not in the accessibility tree`).not.toContain(SUB.bob.slice(0, 8))
      await expect(account.getByRole('button', { name: /복사/ })).toHaveCount(0)
      const reveal = account.getByRole('button', { name: '사용자 ID 보기' })
      await expect(reveal).toHaveAttribute('aria-expanded', 'false')
      if (where === '400px') await reveal.tap()
      else await reveal.click()
      expect(await account.locator('code').textContent(), where).toBe(SUB.bob)
      await expect(account.getByRole('button', { name: '사용자 ID 복사' })).toBeVisible()
      expect(u.seen, where).toEqual({ faults: [], foreign: [] })
      await u.context.close()
    }
  })
  // Display profiles off (E-80's default): nothing new is on the wire or on screen.
  test('(w) with display profiles off, no profile key reaches the page and no profile line is drawn', async ({
    browser,
  }) => {
    const a = await signedInContext(browser, 'alice')
    const members = await apiGet<Record<string, unknown> & { members: Record<string, unknown>[] }>(a.page, '/api/members')
    expect(Object.keys(members).sort(), 'the members body keeps its three keys').toEqual(['audit', 'can_manage_admins', 'members'])
    for (const m of members.members) {
      expect(Object.keys(m).filter((k) => PROFILE_KEYS.includes(k)), String(m.sub)).toEqual([])
    }
    const status = await apiGet<{ user: Record<string, unknown> }>(a.page, '/api/auth/status')
    expect(Object.keys(status.user).sort()).toEqual(['is_admin', 'sub'])
    expect(Object.keys(status).sort(), 'no profiles_collected while collection is off').toEqual([
      'auth_required',
      'authenticated',
      'end_session_available',
      'mode',
      'user',
    ])
    await expect(libraryHeader(a.page).getByTestId('self-name')).toHaveText('로그인됨')
    await openSettings(a.page)
    const list = a.page.getByRole('dialog', { name: '설정' }).getByRole('list', { name: '회원 목록' })
    await expect(list.getByRole('listitem').first()).toBeVisible()
    await expect(list.locator('[data-testid^="member-"]')).toHaveCount(0)
    await expect(list).not.toContainText('확인 불가')
    await expect(list.locator('img')).toHaveCount(0)
    expect(a.seen).toEqual({ faults: [], foreign: [] })
    await a.context.close()
  })

  // ---- display profiles on (E-80, MB-4): run by step 6 of e2e-oidc.sh only ----

  /** A picture is shown when its <img> is there, loaded and not transparent. */
  async function pictureState(avatar: ReturnType<Page['locator']>): Promise<'picture' | 'default'> {
    return avatar.evaluate((el) => {
      const img = el.querySelector('img')
      if (img === null) return 'default'
      return img.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity !== '0' ? 'picture' : 'default'
    })
  }

  async function avatarBox(avatar: ReturnType<Page['locator']>) {
    const b = await avatar.boundingBox()
    return { w: Math.round(b?.width ?? 0), h: Math.round(b?.height ?? 0) }
  }

  test('(x1) @profile a member sees only their own name and default picture, and asks for nobody else’s', async ({
    browser,
  }) => {
    for (const [opts, where] of [
      [DESKTOP, '1440px'],
      [TOUCH, '400px'],
    ] as const) {
      const context = await browser.newContext({ baseURL: BASE, ...opts })
      const page = await context.newPage()
      const seen = guard(page)
      const asked: string[] = []
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname
        if (path.startsWith('/api/members') || path === '/api/auth/avatar') asked.push(path)
      })
      await signIn(page, 'bob')
      const nav = libraryHeader(page)
      const row = nav.getByTestId('header-account')
      await expect(row.getByTestId('self-name'), where).toHaveText(LONG_NAME)
      await expect(row, `${where}: a 64-character name is read in the area's name`).toHaveAccessibleName(`계정 ${LONG_NAME}`)
      expect(await pictureState(row.locator('[data-avatar]')), 'uni-auth’s picture was a 404: the default').toBe('default')
      expect(await row.locator('[data-avatar] img').count()).toBe(0)
      await headerHolds(page, nav, where)
      await noSubIn(row, SUB.bob, where)
      expect([...asked], `${where}: the screen asked for no member list and no picture`).toEqual([])
      const status = await apiGet<{ user: Record<string, unknown> }>(page, '/api/auth/status')
      expect(status.user, 'the session’s own profile only').toMatchObject({ sub: SUB.bob, name: LONG_NAME, email: LONG_EMAIL })
      expect(status.user.avatar_url).toBeUndefined()
      expect((await api(page, 'GET', '/api/members')).status).toBe(403)
      expect((await api(page, 'GET', `/api/members/${SUB.alice}/avatar`)).status).toBe(403)
      expect(await page.content()).not.toContain('관리자 앨리스')
      expect(seen, where).toEqual({ faults: [], foreign: [] })
      await context.close()
    }
  })

  test('(x2) @profile a name made of markup is shown as text, at 900 and 1440', async ({ browser }) => {
    const u = await signedInContext(browser, 'mallory', { viewport: { width: 900, height: 860 } })
    const row = libraryHeader(u.page).getByTestId('header-account')
    await expect(row).toHaveAccessibleName(`계정 ${MARKUP_NAME}`)
    const avatar = row.locator('[data-avatar]')
    await expect.poll(() => pictureState(avatar)).toBe('picture')
    expect(await row.locator('img').count(), 'only the picture itself').toBe(1)
    expect(await row.locator('img').getAttribute('src')).toBe('/api/auth/avatar')
    await expect(row.getByTestId('self-name')).toHaveText(MARKUP_NAME)
    await u.page.setViewportSize({ width: 1440, height: 900 })
    await expect(row.getByTestId('self-name')).toHaveText(MARKUP_NAME)
    await noSubIn(row, SUB.mallory, '900→1440')
    expect(u.seen).toEqual({ faults: [], foreign: [] })
    await u.context.close()
  })

  test('(x3) @profile the admin’s member list: name, email, picture, provider and what is not known', async ({
    browser,
  }) => {
    for (const [opts, where] of [
      [DESKTOP, '1440px'],
      [TOUCH, '400px'],
    ] as const) {
      const a = await signedInContext(browser, 'alice', opts)
      const body = await apiGet<{ profiles_collected?: boolean }>(a.page, '/api/members')
      expect(body.profiles_collected).toBe(true)
      const self = libraryHeader(a.page).getByTestId('header-account')
      await expect(self.getByTestId('self-name')).toHaveText('관리자 앨리스')
      await expect.poll(() => pictureState(self.locator('[data-avatar]'))).toBe('picture')
      await openSettings(a.page)

      const alice = memberRow(a.page, SUB.alice)
      await expect(alice.getByTestId('member-name')).toHaveText('관리자 앨리스')
      await expect(alice.getByTestId('member-email')).toHaveText(LONG_EMAIL)
      await expect.poll(() => pictureState(alice.locator('[data-avatar]'))).toBe('picture')
      const email = alice.getByTestId('member-email')
      expect(
        await email.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth),
        `${where}: the whole address is on screen`,
      ).toBe(true)

      const bob = memberRow(a.page, SUB.bob)
      await expect(bob.getByTestId('member-name')).toHaveText(LONG_NAME)
      await expect(bob.getByTestId('member-email')).toHaveText(`${LONG_EMAIL} (확인되지 않은 주소)`)
      expect(await pictureState(bob.locator('[data-avatar]'))).toBe('default')

      const mallory = memberRow(a.page, SUB.mallory)
      await expect(mallory.getByTestId('member-name')).toHaveText(MARKUP_NAME)
      await expect(mallory.getByTestId('member-email')).toHaveText('이메일 없음')
      await expect(mallory).not.toContainText('다음에 로그인')
      await expect.poll(() => pictureState(mallory.locator('[data-avatar]'))).toBe('picture')

      const carol = memberRow(a.page, SUB_CAROL)
      await expect(carol.getByTestId('member-unknown')).toContainText('확인 불가')
      await expect(carol.getByTestId('member-unknown')).toContainText('이 회원이 다음에 로그인하면 채워집니다')
      await expect(carol.getByTestId('member-email')).toHaveCount(0)
      expect(await pictureState(carol.locator('[data-avatar]'))).toBe('default')

      // alice's userinfo says google; mallory's says <b>x</b>, which is no identifier; bob's and carol's say nothing.
      await expect(alice.getByTestId('member-provider'), 'alice: the provider userinfo named').toHaveText('로그인 제공자 google')
      await expect(a.page.getByTestId('account-provider'), 'the session’s own provider in 계정').toHaveText('로그인 제공자 google')
      for (const [name, row] of [['bob', bob], ['mallory', mallory], ['carol', carol]] as const) {
        await expect(row.getByTestId('member-provider'), `${name}: no provider`).toHaveText('로그인 제공자 확인 불가')
      }
      expect(await mallory.locator('b').count(), 'mallory: the rejected value is not markup either').toBe(0)
      for (const [name, row] of [['alice', alice], ['bob', bob], ['mallory', mallory], ['carol', carol]] as const) {
        expect(await avatarBox(row.locator('[data-avatar]')), `${name}: one box for every case`).toEqual({ w: 24, h: 24 })
      }
      await expect(alice).toContainText('관리자')
      await alice.getByRole('button', { name: /전체 보기/ }).click()
      expect(await alice.locator('code').textContent()).toBe(SUB.alice)
      expect(a.seen, where).toEqual({ faults: [], foreign: [] })
      await a.context.close()

      // bob has a profile but his userinfo names no provider: 계정 says so.
      const b = await signedInContext(browser, 'bob', opts)
      await openSettings(b.page)
      await expect(b.page.getByTestId('account-provider'), `${where}: bob's own 계정`).toHaveText('로그인 제공자 확인 불가')
      expect(b.seen, where).toEqual({ faults: [], foreign: [] })
      await b.context.close()
    }
  })

  test('(x4) @profile a picture that fails to load leaves the default in the same box', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE })
    const page = await context.newPage()
    const seen = guard(page)
    await signIn(page, 'alice')
    await page.route(`**/api/members/${SUB.mallory}/avatar`, (r) => r.fulfill({ status: 404, body: '' }))
    await page.route(`**/api/members/${SUB.alice}/avatar`, (r) =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: 'not a picture' }),
    )
    await page.route('**/api/auth/avatar', (r) => r.abort('connectionfailed'))
    await page.reload()
    const self = libraryHeader(page).getByTestId('header-account')
    await expect(self.getByTestId('self-name')).toHaveText('관리자 앨리스')
    await openSettings(page)
    for (const [why, avatar] of [
      ['404', memberRow(page, SUB.mallory).locator('[data-avatar]')],
      ['not an image', memberRow(page, SUB.alice).locator('[data-avatar]')],
      ['network error', self.locator('[data-avatar]')],
    ] as const) {
      await expect(avatar.locator('img'), why).toHaveCount(0)
      await expect(avatar.locator('svg'), why).toBeVisible()
      expect(await avatarBox(avatar), why).toEqual({ w: 24, h: 24 })
    }
    await headerHolds(page, libraryHeader(page), '1440px, picture failed')
    expect(seen.faults).toEqual([])
    expect(seen.foreign).toEqual([])
    await context.close()
  })

  test('(x5) @profile signing in as someone else shows nothing of the account before, not for a frame', async ({
    browser,
  }) => {
    const context = await browser.newContext({ baseURL: BASE })
    await context.addInitScript(() => {
      const w = window as unknown as { selfSeen: string[] }
      w.selfSeen = []
      new MutationObserver(() => {
        const row = document.querySelector('[data-testid="header-account"]')
        if (row !== null) w.selfSeen.push(`${row.textContent ?? ''}|${String(row.querySelectorAll('img').length)}`)
      }).observe(document, { subtree: true, childList: true, characterData: true })
    })
    const page = await context.newPage()
    const seen = guard(page)
    await signIn(page, 'alice')
    const nav = libraryHeader(page)
    await expect.poll(() => pictureState(nav.getByTestId('header-account').locator('[data-avatar]'))).toBe('picture')
    await nav.getByRole('button', { name: '로그아웃', exact: true }).click()
    await expect(page.getByText(LOGGED_OUT)).toBeVisible()
    for (const text of ['관리자 앨리스', LONG_EMAIL, '/api/auth/avatar']) {
      expect(await page.content(), `the logged-out page: ${text}`).not.toContain(text)
    }
    await expect(page.getByTestId('header-account')).toHaveCount(0)
    // Another person at the same browser: uni-auth's own session goes too, or it signs alice in again.
    await context.clearCookies()
    await page.getByRole('link', { name: '다시 로그인' }).click()
    await chooseUser(page, 'bob')
    await page.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
    await expect(nav.getByTestId('self-name')).toHaveText(LONG_NAME)
    const frames = await page.evaluate(() => (window as unknown as { selfSeen: string[] }).selfSeen)
    expect(frames.length, 'the observer saw the row being drawn').toBeGreaterThan(0)
    for (const f of frames) {
      expect(f, 'no frame of bob’s page carries alice').not.toContain('관리자 앨리스')
      expect(f.endsWith('|0'), `no picture in bob’s row in any frame: ${f}`).toBe(true)
    }
    expect(seen).toEqual({ faults: [], foreign: [] })
    await context.close()
  })

  test('(x6) @profile the server’s own pages carry no profile: sign-in, 403', async ({ page }) => {
    declareSignInPage(page)
    expectConsoleError(page, /status of 403/, 'the refusal page answers 403')
    await page.goto('/')
    await expect(page.getByText('계속하려면 로그인하세요.')).toBeVisible()
    await page.getByRole('link', { name: 'uni-auth로 로그인' }).click()
    await chooseUser(page, 'dave')
    await expect(page.getByText('관리자가 설정의 ‘회원’에 추가하면', { exact: false })).toBeVisible()
    const html = await page.content()
    for (const text of ['데이브 외부인', 'dave@example.test', 'avatar', '<img']) {
      expect(html, `the 403 page: ${text}`).not.toContain(text)
    }
    expect(html).toContain(SUB_DAVE)
  })

  for (const c of [
    { name: '1440px header, one click', touch: false },
    { name: '400px header, one tap', touch: true },
  ] as const) {
    test(`(x7) @profile a 64-character name leaves the held logout where it is: ${c.name}`, async ({ browser }) => {
      test.setTimeout(120_000)
      const h = await heldWriteInLibrary(browser, c.touch)
      await expect(h.nav.getByTestId('self-name')).toHaveText(LONG_NAME)
      await headerHolds(h.page, h.nav, `${c.name}, before`)
      const before = await accountSpot(h.nav)
      if (c.touch) await h.logout.tap()
      else await h.logout.click()
      const saving = h.nav.getByRole('button', { name: '저장 중…' })
      await expect(saving).toBeVisible()
      expect(await accountSpot(h.nav), '저장 중…: the account and the bar are where they were').toEqual(before)
      expect(await centreHits(h.page, '저장 중…'), '저장 중… under the pointer').toBe(true)
      expect(await missedControls(h.nav), "저장 중…: the header's drawn controls take a press").toEqual([])
      const leave = h.nav.getByRole('button', { name: '저장 없이 로그아웃' })
      await expect(leave, 'the wait ran out').toBeVisible({ timeout: 45_000 })
      await expect(h.nav.getByText('읽은 위치 저장이 아직 끝나지 않았습니다.', { exact: false })).toBeVisible()
      await headerHolds(h.page, h.nav, `${c.name}, stalled`, true)
      expect(await accountSpot(h.nav), '저장 없이 로그아웃: the account and the bar are where they were').toEqual(before)
      if (c.touch) await h.page.screenshot({ path: shotPath('mb6-held-400-library.png') })
      expect(await missedControls(h.nav), "저장 없이 로그아웃: the header's drawn controls take a press").toEqual([])
      expect(await centreHits(h.page, '저장 없이 로그아웃'), 'the button centre is what a tap or click lands on').toBe(true)
      expect(h.posts.logout).toBe(0)
      if (c.touch) await leave.tap()
      else await leave.click()
      await expect(h.page.getByText(LOGGED_OUT)).toBeVisible()
      expect(h.posts.logout, 'one tap or click, one POST').toBe(1)
      h.release()
      await h.context.close()
    })
  }

  test('(x8) @profile an address with no break opportunity: the header at 1440 and 400, and 설정 › 계정 at 400px', async ({
    browser,
  }) => {
    const wide = await browser.newContext({ baseURL: BASE })
    const wpage = await wide.newPage()
    await signIn(wpage, 'erin')
    await expect(libraryHeader(wpage).getByTestId('self-name')).toHaveText(ERIN_EMAIL)
    await headerHolds(wpage, libraryHeader(wpage), '1440px, an email alone')
    await wide.close()
    const context = await browser.newContext({ baseURL: BASE, ...TOUCH })
    const page = await context.newPage()
    const seen = guard(page)
    await signIn(page, 'erin')
    const area = libraryHeader(page).getByTestId('header-account')
    await expect(area.getByTestId('self-name')).toHaveText(ERIN_EMAIL)
    await expect(area).toHaveAccessibleName(`계정 ${ERIN_EMAIL}`)
    await headerHolds(page, libraryHeader(page), '400px, an email alone')
    await openSettings(page)
    const dialog = page.getByRole('dialog', { name: '설정' })
    const account = dialog.getByTestId('account-panel')
    await expect(account).toContainText(ERIN_EMAIL)
    const fit = await dialog.evaluate((d) => {
      const panel = d.querySelector('[data-testid="account-panel"]')
      const box = panel?.getBoundingClientRect()
      const widest = Math.max(...[...(panel?.querySelectorAll('*') ?? [])].map((el) => el.getBoundingClientRect().right))
      const scroller = [d, ...d.querySelectorAll('*')].find((el) => el.scrollWidth > el.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
      return { inside: box !== undefined && widest <= box.right + 1, sideways: scroller === undefined ? null : `${scroller.tagName}.${scroller.getAttribute('class') ?? ''}` }
    })
    expect(fit, 'the whole address wraps inside the account area; nothing in the dialog scrolls sideways').toEqual({ inside: true, sideways: null })
    expect(seen).toEqual({ faults: [], foreign: [] })
    await context.close()
  })

  /**
   * Records every state of the self row, with the tab's visibility when it was
   * drawn — in the window and, for a tab that goes on to load another document
   * (a logged-out tab is sent to the server's sign-in page), in its sessionStorage.
   */
  const RECORD_SELF_ROW = (): void => {
    const w = window as unknown as { selfLog: string[]; restored: boolean }
    w.selfLog = []
    w.restored = false
    const keep = (entry: string): void => {
      w.selfLog.push(entry)
      const kept = JSON.parse(sessionStorage.getItem('selfLog') ?? '[]') as string[]
      sessionStorage.setItem('selfLog', JSON.stringify([...kept, entry]))
    }
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) {
        w.restored = true
        sessionStorage.setItem('restored', '1')
        const row = document.querySelector('[data-testid="header-account"]')
        keep(`restored:${row?.textContent ?? ''}|${String(row?.querySelectorAll('img').length ?? 0)}`)
      }
    })
    new MutationObserver(() => {
      const row = document.querySelector('[data-testid="header-account"]')
      if (row !== null) keep(`${document.visibilityState}:${row.textContent ?? ''}|${String(row.querySelectorAll('img').length)}`)
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  }

  test('(x9) @profile a second tab beside a logout lands on the sign-in page with nothing of anyone, and shows the next account once reloaded', async ({
    browser,
  }) => {
    const context = await browser.newContext({ baseURL: BASE })
    await context.addInitScript(RECORD_AFTER_DROP, [...MARKS.alice, SUB.alice])
    const first = await context.newPage()
    const seenFirst = guard(first)
    await signIn(first, 'alice')
    const second = await context.newPage()
    const seenSecond = guard(second)
    await second.goto('/')
    const row2 = libraryHeader(second).getByTestId('header-account')
    await expect(row2.getByTestId('self-name')).toHaveText('관리자 앨리스')
    await expect.poll(() => pictureState(row2.locator('[data-avatar]'))).toBe('picture')

    // Both tabs stay visible, as two windows side by side do: the second learns from the first.
    await libraryHeader(first).getByRole('button', { name: '로그아웃', exact: true }).click()
    await expect(first.getByText(LOGGED_OUT)).toBeVisible()
    await expect(second.getByText(SIGNED_OUT_PAGE), 'the second tab goes to the server’s sign-in page').toBeVisible()
    // Only once it is there does the first tab sign another account in (ruling 20 (나)), so the order is fixed.
    await context.clearCookies()
    await first.getByRole('link', { name: '다시 로그인' }).click()
    await chooseUser(first, 'bob')
    await first.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
    await expect(libraryHeader(first).getByTestId('self-name')).toHaveText(LONG_NAME)

    // Ruling 9c: the server's page has no script and does not follow; it shows nobody's profile.
    await expect(second.getByText(SIGNED_OUT_PAGE)).toBeVisible()
    const page2 = await second.evaluate(() => document.body.innerText)
    for (const m of [...MARKS.alice, ...MARKS.bob]) expect(page2).not.toContain(m)
    await second.reload()
    await expect(row2.getByTestId('self-name'), 'reloaded, it shows the session of that moment').toHaveText(LONG_NAME)
    const r = await afterDrop(second)
    expect(r.dropSeen).toBe(true)
    expect(r.leaked, 'nothing of alice from the drop on').toEqual([])
    expect(seenFirst).toEqual({ faults: [], foreign: [] })
    expect(seenSecond).toEqual({ faults: [], foreign: [] })
    await context.close()
  })

  test('(x10) @profile Back from the logged-out page restores no name or picture (back/forward cache on)', async ({
    playwright,
  }) => {
    // Playwright turns the back/forward cache off for every launch; Chrome keeps it on.
    const browser = await playwright.chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--disable-back-forward-cache'] })
    const context = await browser.newContext({ baseURL: BASE })
    await context.addInitScript(RECORD_SELF_ROW)
    const page = await context.newPage()
    const seen = guard(page)
    await signIn(page, 'alice')
    const nav = libraryHeader(page)
    await expect.poll(() => pictureState(nav.getByTestId('header-account').locator('[data-avatar]'))).toBe('picture')
    await nav.getByRole('button', { name: '로그아웃', exact: true }).click()
    await expect(page.getByText(LOGGED_OUT)).toBeVisible()
    // A page restored from the cache fires pageshow, not load, so wait for the commit only.
    await page.goBack({ waitUntil: 'commit' })
    await page.waitForTimeout(1_500)
    const state = await page.evaluate(() => {
      return {
        restored: sessionStorage.getItem('restored') === '1',
        log: JSON.parse(sessionStorage.getItem('selfLog') ?? '[]') as string[],
      }
    })
    expect(state.restored, 'Chrome restored the page from its back/forward cache, the case under test').toBe(true)
    const fromRestore = state.log.slice(state.log.findIndex((f) => f.startsWith('restored:')))
    for (const f of fromRestore) {
      expect(f, 'no name and no picture after the restore').not.toContain('관리자 앨리스')
      expect(f.endsWith('|0'), `no picture after the restore: ${f}`).toBe(true)
    }
    await expect(page.getByText('관리자 앨리스')).toHaveCount(0)
    expect(seen.faults).toEqual([])
    expect(seen.foreign).toEqual([])
    await browser.close()
  })

  /**
   * Records, in the tab's sessionStorage (it outlives a move to the server's
   * sign-in page), whether anything of `marks` was drawn after the tab first
   * stopped drawing (the root's session-pending placeholder): from then on the
   * session it drew is over, and not one frame may show it.
   */
  const RECORD_AFTER_DROP = (marks: string[]): void => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="session-pending"]') !== null) sessionStorage.setItem('dropSeen', '1')
      if (sessionStorage.getItem('dropSeen') !== '1') return
      const text = (document.body as HTMLElement | null)?.innerText ?? ''
      const leaked = JSON.parse(sessionStorage.getItem('leaked') ?? '[]') as string[]
      const now = marks.filter((m) => text.includes(m) && !leaked.includes(m))
      if (now.length > 0) sessionStorage.setItem('leaked', JSON.stringify([...leaked, ...now]))
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  }

  async function afterDrop(page: Page): Promise<{ dropSeen: boolean; leaked: string[] }> {
    return page.evaluate(() => ({
      dropSeen: sessionStorage.getItem('dropSeen') === '1',
      leaked: JSON.parse(sessionStorage.getItem('leaked') ?? '[]') as string[],
    }))
  }

  const MARKS = {
    alice: ['관리자 앨리스', LONG_EMAIL],
    bob: [LONG_NAME],
  } as const

  for (const c of [
    { who: 'alice', role: 'admin', then: 'switch' },
    { who: 'bob', role: 'member', then: 'logout' },
  ] as const) {
    test(`(x11) @profile 400px: a second tab’s header after the first tab’s logout (${c.role}, then ${c.then})`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ baseURL: BASE, ...TOUCH })
      await context.addInitScript(RECORD_AFTER_DROP, [...MARKS[c.who], SUB[c.who]])
      const first = await context.newPage()
      await signIn(first, c.who)
      const second = await context.newPage()
      const seen = guard(second)
      await second.goto('/')
      await expect(libraryHeader(second).getByTestId('self-name')).toHaveText(c.who === 'alice' ? '관리자 앨리스' : LONG_NAME)

      await libraryHeader(first).getByRole('button', { name: '로그아웃', exact: true }).tap()
      await expect(first.getByText(LOGGED_OUT)).toBeVisible()
      await expect(second.getByText(SIGNED_OUT_PAGE), 'the second tab goes to the server’s sign-in page').toBeVisible()
      await expect(second.getByRole('button', { name: '라이브러리 탐색 열기' })).toHaveCount(0)
      if (c.then === 'switch') {
        await context.clearCookies()
        await first.getByRole('link', { name: '다시 로그인' }).click()
        await chooseUser(first, 'bob')
        await first.waitForURL((url) => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api/'))
        await expect(second.getByText(SIGNED_OUT_PAGE)).toBeVisible()
        await second.reload()
        await expect(libraryHeader(second).getByTestId('self-name')).toHaveText(LONG_NAME)
      }
      const r = await afterDrop(second)
      expect(r.dropSeen).toBe(true)
      expect(r.leaked, `${c.who}: nothing of the session before, from the drop on`).toEqual([])
      expect(seen).toEqual({ faults: [], foreign: [] })
      await context.close()
    })
  }

  for (const c of [
    { who: 'alice', role: 'admin', open: '회원 목록' },
    { who: 'bob', role: 'member', open: '계정' },
  ] as const) {
    test(`(x12) @profile 1440px: a second tab with 설정 open (${c.open}) when the first tab logs out from 설정 (${c.role})`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ baseURL: BASE })
      await context.addInitScript(RECORD_AFTER_DROP, [...MARKS[c.who], SUB[c.who]])
      const first = await context.newPage()
      await signIn(first, c.who)
      const second = await context.newPage()
      const seen = guard(second)
      await second.goto('/')
      await openSettings(second)
      const dialog = second.getByRole('dialog', { name: '설정' })
      if (c.who === 'alice') {
        const row = memberRow(second, SUB.alice)
        await row.scrollIntoViewIfNeeded()
        await expect(row.getByTestId('member-name')).toHaveText('관리자 앨리스')
      } else {
        await expect(dialog.getByTestId('account-panel')).toContainText(LONG_NAME)
      }

      await openSettings(first)
      await first.getByRole('dialog', { name: '설정' }).getByTestId('account-panel').getByRole('button', { name: '로그아웃', exact: true }).click()
      await expect(first.getByText(LOGGED_OUT)).toBeVisible()
      await expect(second.getByText(SIGNED_OUT_PAGE), 'the second tab goes to the server’s sign-in page').toBeVisible()
      await expect(second.getByRole('dialog', { name: '설정' })).toHaveCount(0)
      const r = await afterDrop(second)
      expect(r.dropSeen).toBe(true)
      expect(r.leaked, `${c.who}: nothing of the session before, from the drop on`).toEqual([])
      expect(seen).toEqual({ faults: [], foreign: [] })
      await context.close()
    })
  }

  /** Every name, address and loaded picture of `marks`' account the page shows, for the hold below. */
  async function shown(page: Page, marks: readonly string[]): Promise<{ text: string[]; pictures: number }> {
    return page.evaluate((m) => {
      const text = (document.body as HTMLElement | null)?.innerText ?? ''
      const pictures = [...document.querySelectorAll('[data-avatar] img')].filter(
        (img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0,
      ).length
      return { text: m.filter((x) => text.includes(x)), pictures }
    }, [...marks])
  }

  for (const c of [
    { width: 400, where: 'the library header' },
    { width: 1440, where: 'open 설정 › 회원' },
  ] as const) {
    test(`(x13) @profile ${String(c.width)}px: a logout POST held 8.5 s — the second tab (${c.where}) shows only the notice, then the sign-in page`, async ({
      browser,
    }) => {
      test.setTimeout(90_000)
      const context = await browser.newContext({ baseURL: BASE, ...(c.width === 400 ? TOUCH : {}) })
      await context.addInitScript(RECORD_AFTER_DROP, [...MARKS.alice, SUB.alice])
      const first = await context.newPage()
      await signIn(first, 'alice')
      const second = await context.newPage()
      const seen = guard(second)
      await second.goto('/')
      if (c.width === 400) {
        await expect(libraryHeader(second).getByTestId('self-name')).toHaveText('관리자 앨리스')
      } else {
        await openSettings(second)
        const row = memberRow(second, SUB.alice)
        await row.scrollIntoViewIfNeeded()
        await expect(row.getByTestId('member-name')).toHaveText('관리자 앨리스')
      }

      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => (release = resolve))
      const hold: { from?: number } = {}
      await first.route('**/api/auth/logout', async (route) => {
        if (route.request().method() === 'POST') {
          hold.from = Date.now()
          await held
        }
        await route.continue()
      })
      if (c.width === 400) {
        await libraryHeader(first).getByRole('button', { name: '로그아웃', exact: true }).tap({ noWaitAfter: true })
      } else {
        await openSettings(first)
        // The POST is held: do not wait for the navigation it starts.
        await first
          .getByRole('dialog', { name: '설정' })
          .getByTestId('account-panel')
          .getByRole('button', { name: '로그아웃', exact: true })
          .click({ noWaitAfter: true })
      }

      await expect(second.getByText(PENDING_NOTICE), 'the notice, at once').toBeVisible()
      await expect(second.getByRole('button', { name: '다시 불러오기' })).toBeVisible()
      await expect(second.getByRole('button', { name: '라이브러리 탐색 열기' }), 'no drawer to open').toHaveCount(0)
      await expect(second.getByTestId('header-account'), 'no account in any header').toHaveCount(0)
      await expect(second.getByRole('dialog', { name: '설정' })).toHaveCount(0)
      await expect.poll(() => hold.from, 'the POST reaches the hold').toBeDefined()
      const heldFrom = hold.from ?? 0
      // Held from the POST's arrival, checking all along: the session is still alice's, and nothing of hers is drawn.
      while (Date.now() - heldFrom < 8_500) {
        expect(await shown(second, [...MARKS.alice, SUB.alice])).toEqual({ text: [], pictures: 0 })
        await second.waitForTimeout(500)
      }
      await expect(second.getByText(PENDING_NOTICE), 'still only the notice after 8.5 s').toBeVisible()
      const heldMs = Date.now() - heldFrom
      console.log(`X13_HOLD width=${String(c.width)} heldMs=${String(heldMs)}`)
      expect(heldMs, 'the POST was held at least 8 s').toBeGreaterThanOrEqual(8_000)
      release()
      await expect(first.getByText(LOGGED_OUT)).toBeVisible()
      await expect(second.getByText(SIGNED_OUT_PAGE), 'after the POST lands: the server’s sign-in page').toBeVisible({ timeout: 15_000 })
      expect(await shown(second, [...MARKS.alice, SUB.alice])).toEqual({ text: [], pictures: 0 })
      const r = await afterDrop(second)
      expect(r.dropSeen).toBe(true)
      expect(r.leaked, 'nothing of alice from the drop on').toEqual([])
      expect(seen).toEqual({ faults: [], foreign: [] })
      await context.close()
    })
  }

  for (const [opts, where] of [
    [DESKTOP, '1440px'],
    [TOUCH, '400px'],
  ] as const) {
    test(`(x14) @profile collection on, an account with no name or email: 계정 정보 확인 필요 and the way to fix it, no id: ${where}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ baseURL: BASE, ...opts })
      const page = await context.newPage()
      const seen = guard(page)
      await signIn(page, 'frank')
      const status = await apiGet<Record<string, unknown>>(page, '/api/auth/status')
      expect(status.profiles_collected, 'collection on: the status says so').toBe(true)
      const area = libraryHeader(page).getByTestId('header-account')
      await expect(area.getByTestId('self-name')).toHaveText('계정 정보 확인 필요')
      await expect(area).toHaveAccessibleName('계정 계정 정보 확인 필요')
      await expect(area).toHaveAccessibleDescription('다시 로그인하면 이름·이메일이 표시됩니다.')
      await headerHolds(page, libraryHeader(page), where)
      await noSubIn(area, SUB_FRANK, where)
      await openSettings(page)
      const account = page.getByRole('dialog', { name: '설정' }).getByTestId('account-panel')
      await expect(account.getByTestId('account-name')).toHaveText('계정 정보 확인 필요')
      await expect(account).toContainText('다시 로그인하면 이름·이메일이 표시됩니다.')
      await noSubIn(account, SUB_FRANK, `${where} 설정 › 계정`)
      expect(seen).toEqual({ faults: [], foreign: [] })
      await context.close()
    })

    test(`(x15) @profile the viewer's bar carries the same account and the one logout at its right: ${where}`, async ({ browser }) => {
      const context = await browser.newContext({ baseURL: BASE, ...opts })
      const page = await context.newPage()
      const seen = guard(page)
      await signIn(page, 'alice')
      const { cloverSid, cloverBook } = await facts(page)
      await openViewerDirect(page, cloverSid, cloverBook, 1)
      const bar = viewerTopBar(page)
      if (where === '400px') {
        const box = await viewer(page).boundingBox()
        await page.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
      } else await wakeChrome(page)
      await expect(bar).toHaveAttribute('data-visible', 'true')
      const area = bar.getByTestId('header-account')
      await expect(area.getByTestId('self-name')).toHaveText('관리자 앨리스')
      await expect.poll(() => pictureState(area.locator('[data-avatar]'))).toBe('picture')
      expect(await page.getByRole('button', { name: '로그아웃', exact: true }).count(), 'one logout on screen').toBe(1)
      expect(await page.locator('[data-testid="header-account"]:visible').count(), 'one account area on screen').toBe(1)
      await headerHolds(page, bar, `${where} viewer`)
      await noSubIn(area, SUB.alice, `${where} viewer`)
      expect(seen).toEqual({ faults: [], foreign: [] })
      await context.close()
    })
  }

  /**
   * MB-6's evidence: the library's top bar, a series screen's, 설정 › 계정 and the viewer's bar at
   * 1440, 900, 740 and 400, as `mb6-{label}-{width}-{place}.png` under this test's output directory.
   */
  async function captureAccount(browser: Browser, user: User | 'erin' | 'frank', label: string): Promise<void> {
    for (const [opts, width] of [
      [DESKTOP, 1440],
      [{ viewport: { width: 900, height: 860 } }, 900],
      [{ ...TOUCH, viewport: { width: 740, height: 860 } }, 740],
      [TOUCH, 400],
    ] as const) {
      const touch = width < 768
      const context = await browser.newContext({ baseURL: BASE, ...opts })
      const page = await context.newPage()
      await signIn(page, user)
      const { cloverSid, cloverBook } = await facts(page)
      const shot = (place: string) => page.screenshot({ path: shotPath(`mb6-${label}-${String(width)}-${place}.png`) })
      await expect(libraryHeader(page).getByTestId('header-account')).toBeVisible()
      await shot('library')
      await page.goto(`/series/${cloverSid}`)
      await expect(libraryHeader(page).getByRole('button', { name: '라이브러리', exact: true })).toBeVisible()
      await shot('series')
      await page.goto('/')
      await expect(libraryHeader(page).getByTestId('header-account')).toBeVisible()
      await openSettings(page)
      await expect(page.getByRole('dialog', { name: '설정' }).getByTestId('account-panel')).toBeVisible()
      await page.getByRole('dialog', { name: '설정' }).getByTestId('account-panel').scrollIntoViewIfNeeded()
      await shot('settings')
      await page.keyboard.press('Escape')
      await openViewerDirect(page, cloverSid, cloverBook, 1)
      if (touch) {
        const box = await viewer(page).boundingBox()
        await page.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
      } else await wakeChrome(page)
      await expect(viewerTopBar(page)).toHaveAttribute('data-visible', 'true')
      // The bar fades in: the capture waits for the end of the fade, not its first frame.
      await expect.poll(() => viewerTopBar(page).evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
      await expect(viewerTopBar(page).getByTestId('header-account')).toBeVisible()
      await shot('viewer')
      await context.close()
    }
  }

  test('(y1) captures of the account area with collection off (MB-6 evidence)', async ({ browser }) => {
    test.setTimeout(120_000)
    await captureAccount(browser, 'bob', 'collection-off')
  })

  test('(y2) @profile captures of the account area: a name, an email alone, no profile, a long name (MB-6 evidence)', async ({
    browser,
  }) => {
    test.setTimeout(240_000)
    await captureAccount(browser, 'alice', 'name')
    await captureAccount(browser, 'erin', 'email-only')
    await captureAccount(browser, 'frank', 'no-profile')
    await captureAccount(browser, 'bob', 'long-name')
  })

  /**
   * MB-6's rule for both bars, as a table: at every width the account (picture, label, logout)
   * ends the bar's first row, the logout against the bar's right padding; what wraps when a row
   * overflows is the other controls, never the account; the account adds no row (the bar is as
   * tall with the account hidden); every drawn control is on screen and none overlaps another.
   */
  const RULE_WIDTHS = [360, 400, 600, 740, 768, 900, 1024, 1280, 1440] as const
  async function barRule(bar: ReturnType<Page['locator']>, rows = true): Promise<string[]> {
    const fails = await bar.evaluateAll((all) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const area = b?.querySelector<HTMLElement>('[data-testid="header-account"]')
      if (b === undefined || area === null || area === undefined) return ['no bar or no account area']
      const logout = area.querySelector('form[action$="/api/auth/logout"] button')?.getBoundingClientRect()
      if (logout === undefined) return ['no logout']
      const fails: string[] = []
      const box = b.getBoundingClientRect()
      const padRight = parseFloat(getComputedStyle(b).paddingRight)
      // A segmented control's options one by one, so two options that overlap are two boxes that overlap.
      const sel = 'input, select, button, [role="radiogroup"] label, [role="group"], [role="heading"]'
      const visible = (el: Element) => {
        const r = el.getBoundingClientRect()
        // Layout of what is drawn: under 8 px is a visually hidden radio or word; presence is `NEEDS`' (stateRule).
        return r.width >= 8 && r.height >= 8 && getComputedStyle(el).visibility !== 'hidden'
      }
      const outside = [...b.querySelectorAll(sel)].filter((el) => !area.contains(el) && visible(el))
      const top = outside.filter((el) => !outside.some((o) => o !== el && o.contains(el)))
      const items = [...top, area].map((el) => ({
        name: el === area ? 'account' : (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 12),
        r: el.getBoundingClientRect(),
      }))
      const firstTop = Math.min(...items.map((i) => i.r.top))
      const a = area.getBoundingClientRect()
      if (a.top - firstTop > 12) fails.push(`account on a later row (top ${a.top.toFixed(0)} vs first row ${firstTop.toFixed(0)})`)
      const gap = box.right - padRight - logout.right
      if (Math.abs(gap) > 1) fails.push(`logout ${gap.toFixed(0)}px from the right padding`)
      for (const i of items) {
        if (i.r.left < -1 || i.r.right > window.innerWidth + 1) fails.push(`${i.name} off screen`)
      }
      for (const [x, one] of items.entries()) {
        for (const other of items.slice(x + 1)) {
          const p = one.r
          const q = other.r
          if (p.left < q.right - 1 && p.right > q.left + 1 && p.top < q.bottom - 1 && p.bottom > q.top + 1) {
            fails.push(`${one.name} overlaps ${other.name}`)
          }
        }
      }
      const withIt = box.height
      const display = area.style.display
      area.style.display = 'none'
      const without = b.getBoundingClientRect().height
      area.style.display = display
      if (Math.abs(withIt - without) > 1) fails.push(`ROWS adds a row: ${withIt.toFixed(0)} vs ${without.toFixed(0)}px without it`)
      if (fails.length > 0) {
        fails.push(
          `at: ${items.map((i) => `${i.name} ${[i.r.left, i.r.top, i.r.width, i.r.height].map((v) => v.toFixed(0)).join(',')}`).join(' ; ')}`,
        )
      }
      return fails
    })
    return rows ? fails.map((f) => f.replace(/^ROWS /, '')) : fails.filter((f) => !f.startsWith('ROWS ') && !f.startsWith('at: '))
  }

  /**
   * The label's share of the row (MB-6 r3 (4)): cut or at 0 only where the room is really gone —
   * the label box at its own cap, or the bar's stretching element (the library's search field, the
   * viewer's title) at its minimum. Below 768 the label is read, not drawn ('hidden').
   */
  type NameState = 'hidden' | 'full' | 'cut'
  async function nameRule(bar: ReturnType<Page['locator']>): Promise<{ state: NameState; width: number; fail: string | null }> {
    return bar.evaluateAll((all) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const el = b?.querySelector<HTMLElement>('[data-testid="self-name"]')
      const area = b?.querySelector<HTMLElement>('[data-testid="header-account"]')
      if (b === undefined || el === null || el === undefined || area === null || area === undefined) {
        return { state: 'hidden' as const, width: 0, fail: 'no label' }
      }
      const st = getComputedStyle(el)
      const hidden = st.position === 'absolute' && el.getBoundingClientRect().width <= 1
      const w = hidden ? 0 : el.getBoundingClientRect().width
      const cut = hidden || w < 1 || el.scrollWidth > el.clientWidth + 1
      if (!cut) {
        // A whole label leaves the rest of its row to the stretching element: none of it may lie unused while
        // the search field on that row is under its 400 px.
        const ar = area.getBoundingClientRect()
        const sf = b.querySelector('input[type="search"]')?.parentElement?.getBoundingClientRect()
        const gap = parseFloat(getComputedStyle(b).columnGap) || 0
        if (sf !== undefined && sf.top < ar.bottom && sf.bottom > ar.top && sf.width < 399) {
          const unused = ar.left - sf.right - gap
          const others = [...b.querySelectorAll('select, [role="radiogroup"]')]
            .map((x) => x.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.top < ar.bottom && r.bottom > ar.top && r.left > sf.right)
          if (others.length === 0 && unused > 1) {
            return { state: 'full' as const, width: w, fail: `search ${sf.width.toFixed(0)}px with ${unused.toFixed(0)}px of its row unused` }
          }
        }
        return { state: 'full' as const, width: w, fail: null }
      }
      const state = hidden ? ('hidden' as const) : ('cut' as const)
      const cap = st.maxWidth === 'none' ? Infinity : parseFloat(st.maxWidth)
      if (w >= cap - 1) return { state, width: w, fail: null }
      const a = area.getBoundingClientRect()
      // Only room on the account's own row could have gone to the label.
      const onRow = (r: DOMRect) => r.top < a.bottom && r.bottom > a.top
      const search = b.querySelector('input[type="search"]')?.parentElement
      const title = b.querySelector('[role="heading"]')
      const why: string[] = []
      if (search !== null && search !== undefined && onRow(search.getBoundingClientRect())) {
        const min = parseFloat(getComputedStyle(search).minWidth) || 0
        const sw = search.getBoundingClientRect().width
        if (sw > min + 1) why.push(`search ${sw.toFixed(0)}px over its ${min.toFixed(0)}px minimum`)
      } else if (title !== null && onRow(title.getBoundingClientRect())) {
        const tw = title.getBoundingClientRect().width
        if (tw > 1) why.push(`title ${tw.toFixed(0)}px`)
      }
      // Room left unused on the account's row: the gap between the account and what ends before it.
      const gapX = parseFloat(getComputedStyle(b).columnGap) || 0
      const before = [...b.querySelectorAll('input, select, button, [role="radiogroup"], [role="heading"]')]
        .filter((x) => !area.contains(x))
        .map((x) => x.getBoundingClientRect())
        .filter((r) => onRow(r) && r.right <= a.left + 1)
      const end = Math.max(b.getBoundingClientRect().left + parseFloat(getComputedStyle(b).paddingLeft), ...before.map((r) => r.right))
      const free = a.left - end - gapX
      if (free > 1) why.push(`${free.toFixed(0)}px of its row unused`)
      const fail = why.length > 0 ? `label ${state} at ${w.toFixed(0)}px (cap ${String(cap)}) while ${why.join(', ')}` : null
      return { state, width: w, fail }
    })
  }

  /** The table's expectation per cell from 768 px: a short name or the state whole, a 64-character name or a long address cut but partly seen. Below 768 the rule above decides. */
  function labelWant(user: string, width: number): NameState | null {
    if (width < 768) return null
    return user === 'alice' || user === 'frank' ? 'full' : 'cut'
  }
  function labelFails(where: string, user: string, width: number, got: { state: NameState; width: number; fail: string | null }): string[] {
    const out: string[] = []
    if (got.fail !== null) out.push(`${where}: ${got.fail}`)
    const want = labelWant(user, width)
    if (want !== null && got.state !== want) out.push(`${where}: label ${got.state}, want ${want}`)
    if (want === 'cut' && got.width < 1) out.push(`${where}: label cut to 0px`)
    return out
  }

  /**
   * No room left lying (MB-6 r3, Orchestrator 11-28): on any row of the bar that holds something which could
   * still grow — a search field under its 400 px, a cut label under its cap, a cut title — no gap between two
   * neighbours exceeds the bar's gap; a search field alone on its row fills the row's content box or its 400 px.
   */
  async function slackRule(bar: ReturnType<Page['locator']>): Promise<string[]> {
    return bar.evaluateAll((all) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const area = b?.querySelector<HTMLElement>('[data-testid="header-account"]')
      if (b === undefined || area === null || area === undefined) return ['no bar or no account area']
      const cs = getComputedStyle(b)
      const gap = parseFloat(cs.columnGap) || 0
      const box = b.getBoundingClientRect()
      const left = box.left + parseFloat(cs.paddingLeft)
      const right = box.right - parseFloat(cs.paddingRight)
      const search = b.querySelector('input[type="search"]')?.parentElement ?? null
      const heading = b.querySelector<HTMLElement>('[role="heading"]')
      const name = area.querySelector<HTMLElement>('[data-testid="self-name"]')
      const cutText = (el: HTMLElement) => [el, ...el.querySelectorAll<HTMLElement>('*')].some((x) => x.scrollWidth > x.clientWidth + 1)
      const nodes = [
        ...[...b.querySelectorAll<HTMLElement>('button, [role="radiogroup"], [role="heading"]')].filter((x) => !area.contains(x)),
        // The sort select with its 'Sort' caption, which is drawn from 1280 px.
        ...[...b.querySelectorAll('select')].flatMap((x) => (x.parentElement === null ? [] : [x.parentElement])),
        ...(search === null ? [] : [search]),
        area,
      ].filter((x) => !nodes0(x))
      function nodes0(x: HTMLElement): boolean {
        const r = x.getBoundingClientRect()
        return (r.width < 1 && x !== heading) || getComputedStyle(x).visibility === 'hidden' || (search !== null && search.contains(x) && x !== search)
      }
      const items = nodes
        .filter((x) => !nodes.some((o) => o !== x && o.contains(x)))
        .map((x) => ({ x, r: x.getBoundingClientRect() }))
      const fails: string[] = []
      const rows: (typeof items)[] = []
      for (const it of items.sort((p, q) => p.r.top - q.r.top)) {
        const row = rows.find((rw) => rw.some((o) => it.r.top < o.r.bottom - 2 && it.r.bottom > o.r.top + 2))
        if (row === undefined) rows.push([it])
        else row.push(it)
      }
      for (const row of rows) {
        row.sort((p, q) => p.r.left - q.r.left)
        const grows: string[] = []
        for (const it of row) {
          if (it.x === search && it.r.width < 399) grows.push(`search ${it.r.width.toFixed(0)}px`)
          if (heading !== null && it.x === heading && cutText(heading)) grows.push(`title cut at ${it.r.width.toFixed(0)}px`)
          if (it.x === area && name !== null) {
            const cap = parseFloat(getComputedStyle(name).maxWidth) || Infinity
            const w = name.getBoundingClientRect().width
            if (cutText(name) && w < cap - 1) grows.push(`label cut at ${w.toFixed(0)}px`)
          }
        }
        if (row.length === 1 && row[0]?.x === search) {
          const want = Math.min(right - left, 400)
          if (Math.abs((row[0]?.r.width ?? 0) - want) > 1) fails.push(`search alone on its row is ${(row[0]?.r.width ?? 0).toFixed(0)}px, want ${want.toFixed(0)}`)
          continue
        }
        if (grows.length === 0) continue
        for (let i = 1; i < row.length; i++) {
          const g = (row[i]?.r.left ?? 0) - (row[i - 1]?.r.right ?? 0)
          if (g > gap + 1) fails.push(`${g.toFixed(0)}px gap at x ${(row[i - 1]?.r.right ?? 0).toFixed(0)} while ${grows.join(', ')}; row ${row.map((o) => `${o.x.tagName.toLowerCase()}${o.x.dataset.testid === undefined ? '' : `#${o.x.dataset.testid}`} ${o.r.left.toFixed(0)}-${o.r.right.toFixed(0)}`).join(' | ')}`)
        }
        const first = row[0]
        const last = row[row.length - 1]
        if (first !== undefined && first.r.left - left > 1) fails.push(`row starts ${(first.r.left - left).toFixed(0)}px in while ${grows.join(', ')}`)
        if (last !== undefined && right - last.r.right > 1) fails.push(`row ends ${(right - last.r.right).toFixed(0)}px short while ${grows.join(', ')}`)
      }
      return fails
    })
  }

  /**
   * The numbers ui-spec §8.7 gives for the library bar with an account, at one width: the label's cap (144 px,
   * 224 px from 1024), the area's gap (4 px, 8 px from 768), the logout's word (drawn from 1024), its title (the
   * label), the SORT caption and the 보기 방식 option names (drawn from 1280), and on a series screen the search
   * field below the account's row below 512 px.
   */
  async function accountFacts(bar: ReturnType<Page['locator']>, width: number, series: boolean): Promise<string[]> {
    return bar.evaluateAll(
      (all, { width, series }) => {
        const b = all.find((el) => el.getBoundingClientRect().width > 0)
        const area = b?.querySelector<HTMLElement>('[data-testid="header-account"]')
        const name = area?.querySelector<HTMLElement>('[data-testid="self-name"]')
        if (b === undefined || area === null || area === undefined || name === null || name === undefined) return ['no account area']
        const fails: string[] = []
        const cap = parseFloat(getComputedStyle(name).maxWidth)
        if (cap !== (width >= 1024 ? 224 : 144)) fails.push(`label cap ${String(cap)}px`)
        const gap = parseFloat(getComputedStyle(area).columnGap)
        if (gap !== (width >= 768 ? 8 : 4)) fails.push(`account gap ${String(gap)}px`)
        if (!(name.title === name.textContent || name.title.startsWith(`${name.textContent ?? ''} — `))) fails.push(`label title "${name.title}"`)
        const word = [...area.querySelectorAll<HTMLElement>('form[action$="/api/auth/logout"] > button span')].some(
          // Below 1024 the words' cell is visually hidden (1 px, clipped) while the word inside keeps its width.
          (x) => x.textContent?.trim() === '로그아웃' && (x.parentElement?.getBoundingClientRect().width ?? 0) > 8,
        )
        if (word !== width >= 1024) fails.push(`the logout's word is ${word ? '' : 'not '}drawn`)
        const caption = [...b.querySelectorAll<HTMLElement>('span')].find((x) => x.textContent?.trim().toUpperCase() === 'SORT')
        const captionDrawn = caption !== undefined && caption.getBoundingClientRect().width > 0
        if (captionDrawn !== width >= 1280) fails.push(`the SORT caption is ${captionDrawn ? '' : 'not '}drawn`)
        const opts = [...b.querySelectorAll<HTMLElement>('[role="radiogroup"] .seg-opt')]
        const named = opts.length > 0 && opts.every((x) => parseFloat(getComputedStyle(x).fontSize) > 0)
        if (named !== width >= 1280) fails.push(`the 보기 방식 names are ${named ? '' : 'not '}drawn`)
        if (series) {
          const a = area.getBoundingClientRect()
          const f = b.querySelector('input[type="search"]')?.parentElement?.getBoundingClientRect()
          const below = f !== undefined && f.top >= a.bottom
          if (below !== width < 512) fails.push(`the search field is ${below ? '' : 'not '}below the account's row`)
        }
        return fails
      },
      { width, series },
    )
  }

  /** The widths the sweep measures: every 20 px from 360 to 1440, and each breakpoint in the bars' code and the pixel below it. */
  const BREAKPOINTS = [400, 512, 720, 768, 1024, 1140, 1280] as const
  const SWEEP = [...new Set([...Array.from({ length: 55 }, (_, i) => 360 + i * 20), ...BREAKPOINTS.flatMap((w) => [w - 1, w])])].sort((p, q) => p - q)

  test('(z2) @profile a sweep of widths: the account ends the first row and no room lies unused (MB-6 r3)', async ({ browser }) => {
    test.setTimeout(900_000)
    const fails: string[] = []
    for (const user of ['alice', 'erin'] as const) {
      for (const touch of [true, false]) {
        const widths = SWEEP.filter((w) => (w < 768) === touch)
        const context = await browser.newContext({
          baseURL: BASE,
          viewport: { width: widths[0] ?? 400, height: 900 },
          ...(touch ? { hasTouch: true, isMobile: true } : {}),
        })
        const page = await context.newPage()
        await signIn(page, user)
        const { cloverSid, cloverBook } = await facts(page)
        const screens = [
          { name: 'library', open: () => page.goto('/'), bar: () => libraryHeader(page), rows: true },
          { name: 'series', open: () => page.goto(`/series/${cloverSid}`), bar: () => libraryHeader(page), rows: false },
        ] as const
        for (const sc of screens) {
          await sc.open()
          await expect(sc.bar().getByTestId('header-account')).toBeVisible()
          for (const width of widths) {
            await page.setViewportSize({ width, height: 900 })
            const where = `${user} ${String(width)} ${sc.name}`
            for (const f of await barRule(sc.bar(), sc.rows)) fails.push(`${where}: ${f}`)
            for (const f of await slackRule(sc.bar())) fails.push(`${where}: ${f}`)
            // The sort box is on the account's row from its breakpoint (720 px; 1280 px on a series screen), below it under.
            const joins = width >= (sc.name === 'library' ? 720 : 1280)
            const sortRow = await sc.bar().evaluateAll((all) => {
              const b = all.find((el) => el.getBoundingClientRect().width > 0)
              const a = b?.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
              const sel = b?.querySelector('select')?.getBoundingClientRect()
              return a === undefined || sel === undefined ? null : sel.top < a.bottom && sel.bottom > a.top
            })
            if (sortRow !== joins) fails.push(`${where}: the sort box is ${sortRow === true ? 'on' : 'not on'} the account's row`)
            for (const f of await accountFacts(sc.bar(), width, sc.name === 'series')) fails.push(`${where}: ${f}`)
          }
        }
        await openViewerDirect(page, cloverSid, cloverBook, 1)
        const bar = viewerTopBar(page)
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 })
          if ((await bar.getAttribute('data-visible')) !== 'true') {
            if (touch) {
              const vb = await viewer(page).boundingBox()
              await page.touchscreen.tap((vb?.x ?? 0) + (vb?.width ?? 0) / 2, (vb?.y ?? 0) + (vb?.height ?? 0) / 2)
            } else await wakeChrome(page)
            await expect(bar).toHaveAttribute('data-visible', 'true')
          }
          const where = `${user} ${String(width)} viewer`
          for (const f of await barRule(bar)) fails.push(`${where}: ${f}`)
          for (const f of await slackRule(bar)) fails.push(`${where}: ${f}`)
        }
        await context.close()
      }
    }
    console.log(`MB-6 sweep: ${String(SWEEP.length)} widths, ${String(fails.length)} failures`)
    expect(fails).toEqual([])
  })

  /**
   * The controls each bar must have in each state (MB-6 r5), named here rather than read off the page, so one
   * that is gone is a failure and not one fewer to check. `text`: what the element's own text starts with.
   * `below`: there only below that width (the code's `lg:hidden`), absent or undrawn from it. `account`: inside
   * the account area. `state`: only in that state.
   */
  interface Need {
    name: string
    sel: string
    text?: string
    below?: number
    account?: true
    state?: 'held' | 'override'
  }
  const SEG = (group: string, options: [string, string][]): Need[] =>
    options.map(([value, label]) => ({ name: `${group} ${label}`, sel: `[role="radiogroup"][aria-label="${group}"] label[data-value="${value}"]` }))
  const ACCOUNT_NEEDS: Need[] = [
    { name: '로그아웃', sel: 'form[action$="/api/auth/logout"] > button', account: true },
    { name: '저장 없이 로그아웃', sel: 'button[data-leave]', account: true, state: 'held' },
  ]
  const SHELF_NEEDS: Need[] = [
    { name: '메뉴', sel: 'button[aria-label="라이브러리 탐색 열기"]', below: 1024 },
    { name: '검색', sel: 'input[type="search"]' },
    { name: '정렬', sel: 'select[aria-label="정렬"]' },
    ...SEG('보기 방식', [
      ['grid', '그리드'],
      ['list', '리스트'],
    ]),
  ]
  const NEEDS: Record<'library' | 'series' | 'viewer', Need[]> = {
    library: [...SHELF_NEEDS, ...ACCOUNT_NEEDS],
    series: [{ name: '라이브러리', sel: 'button', text: '라이브러리' }, ...SHELF_NEEDS, ...ACCOUNT_NEEDS],
    viewer: [
      { name: '뒤로', sel: 'button', text: '뒤로' },
      { name: '라이브러리', sel: 'button[data-role="viewer-library"]' },
      { name: '표지로', sel: 'button', text: '표지로' },
      { name: '개별 설정 칩', sel: 'button[data-role="viewer-override-chip"]', state: 'override' },
      ...SEG('표시 모드', [
        ['single', '단면'],
        ['spread', '양면'],
        ['vertical', '세로'],
      ]),
      ...SEG('읽기 방향', [
        ['ltr', 'L→R'],
        ['rtl', 'R→L'],
      ]),
      ...SEG('맞춤', [
        ['width', '너비'],
        ['height', '높이'],
        ['contain', '화면'],
        ['original', '원본'],
      ]),
      ...ACCOUNT_NEEDS,
    ],
  }
  type Kind = keyof typeof NEEDS
  type State = 'held' | 'override' | undefined
  const needsOf = (kind: Kind, state: State) => NEEDS[kind].filter((n) => n.state === undefined || n.state === state)

  /**
   * A bar in a state (MB-6 r4 (3), r5): the picture is on screen; each control of `NEEDS` for the bar and state
   * is there, drawn, on screen and takes a press at its centre, or — one with `below`, at or past that width —
   * is absent or undrawn; a drawn control not in the table fails as unlisted; then `barRule` without its row rule.
   */
  async function stateRule(bar: ReturnType<Page['locator']>, kind: Kind, state?: State, wake?: () => Promise<void>): Promise<string[]> {
    // The viewer's bar hides itself on a timer, inert and out of reach: a measurement it hid during is taken
    // again once it is woken, so what fails is what is wrong with the bar as drawn.
    for (let attempt = 1; ; attempt++) {
      if (wake !== undefined) await wake()
      const got = await stateRuleOnce(bar, kind, state)
      if ((await bar.getAttribute('data-visible')) !== 'false') return got
      if (attempt === 3) return [...got, 'the bar hid while measured, three times']
    }
  }

  async function stateRuleOnce(bar: ReturnType<Page['locator']>, kind: Kind, state: State): Promise<string[]> {
    const own = await bar.evaluateAll((all, needs) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const area = b?.querySelector<HTMLElement>('[data-testid="header-account"]')
      if (b === undefined || area === null || area === undefined) return ['no bar or no account area']
      const fails: string[] = []
      const picture = area.firstElementChild?.getBoundingClientRect()
      if (picture === undefined) fails.push('no picture')
      else if (picture.left < -1 || picture.right > window.innerWidth + 1 || picture.top < -1 || picture.bottom > window.innerHeight + 1) {
        fails.push('picture off screen')
      }
      const drawn = (x: Element) => {
        const r = x.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && getComputedStyle(x).visibility !== 'hidden'
      }
      const found: Element[] = []
      for (const n of needs) {
        const x = [...b.querySelectorAll(n.sel)].find(
          (el) => (n.account === true) === area.contains(el) && (n.text === undefined || (el.textContent?.trim().startsWith(n.text) ?? false)),
        )
        if (n.below !== undefined && window.innerWidth >= n.below) {
          if (x !== undefined) found.push(x)
          if (x !== undefined && drawn(x)) fails.push(`${n.name} is drawn from ${String(n.below)}px`)
          continue
        }
        if (x === undefined) {
          fails.push(`no ${n.name}`)
          continue
        }
        found.push(x)
        const r = x.getBoundingClientRect()
        if (!drawn(x)) {
          fails.push(`${n.name} is not drawn (${r.width.toFixed(0)}×${r.height.toFixed(0)})`)
          continue
        }
        if (r.left < -1 || r.right > window.innerWidth + 1 || r.top < -1 || r.bottom > window.innerHeight + 1) {
          fails.push(`${n.name} off screen`)
          continue
        }
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        if (at === null || !x.contains(at)) fails.push(`${n.name} takes no press at its centre`)
      }
      // A control with no box is one nobody can see or press; a seg's radio is inside its label.
      const controls = [
        'button, select, input, textarea, a[href], area[href], summary, label, [contenteditable]:not([contenteditable="false"])',
        '[tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"]',
        '[role="tab"], [role="menuitem"], [role="option"], [role="combobox"], [role="textbox"], [role="slider"], [role="spinbutton"]',
      ].join(', ')
      for (const el of b.querySelectorAll(controls)) {
        if (drawn(el) && !found.some((f) => f === el || f.contains(el))) {
          fails.push(`unlisted control ${(el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 30)}`)
        }
      }
      return fails
    }, needsOf(kind, state))
    return [...own, ...(await barRule(bar, false))]
  }

  /**
   * The table checks itself (MB-6 r5 (4)): each control of `NEEDS` for the bar and state, hidden (`display:none`)
   * and then taken out of the DOM, makes `stateRule` fail naming it, and an extra drawn button makes it fail as
   * unlisted. Each is put back before the next.
   */
  async function selfCheck(bar: ReturnType<Page['locator']>, kind: Kind, state: State, wake?: () => Promise<void>): Promise<string[]> {
    const fails: string[] = []
    const seen: string[] = []
    const width = await bar.evaluateAll(() => window.innerWidth)
    const probe = (n: Need | null, how: 'hide' | 'remove' | 'extra' | 'extra-input' | 'restore') =>
      bar.evaluateAll(
        (all, [n, how]) => {
          const w = window as unknown as { mb6?: { x: Element; parent: Node; next: Node | null; style: HTMLStyleElement } | undefined }
          if (how === 'restore') {
            const k = w.mb6
            if (k === undefined) return
            k.style.remove()
            k.x.removeAttribute('data-mb6-probe')
            if (!k.x.isConnected) k.parent.insertBefore(k.x, k.next)
            if (k.x.getAttribute('aria-label') === 'MB6 extra') k.x.remove()
            w.mb6 = undefined
            return
          }
          const b = all.find((el) => el.getBoundingClientRect().width > 0)
          const area = b?.querySelector('[data-testid="header-account"]')
          if (b === undefined || area === null || area === undefined) return
          const style = document.createElement('style')
          document.head.append(style)
          if (how === 'extra' || how === 'extra-input' || n === null) {
            const x = document.createElement(how === 'extra-input' ? 'textarea' : 'button')
            x.setAttribute('aria-label', 'MB6 extra')
            x.textContent = 'MB6 extra'
            b.append(x)
            w.mb6 = { x, parent: b, next: null, style }
            return
          }
          const x = [...b.querySelectorAll(n.sel)].find(
            (el) => (n.account === true) === area.contains(el) && (n.text === undefined || (el.textContent?.trim().startsWith(n.text) ?? false)),
          )
          if (x?.parentNode == null) return
          w.mb6 = { x, parent: x.parentNode, next: x.nextSibling, style }
          x.setAttribute('data-mb6-probe', '')
          if (how === 'hide') style.textContent = '[data-mb6-probe] { display: none !important }'
          else x.remove()
        },
        [n, how] as const,
      )
    for (const n of needsOf(kind, state).filter((x) => x.below === undefined || width < x.below)) {
      for (const how of ['hide', 'remove'] as const) {
        if (wake !== undefined) await wake()
        await probe(n, how)
        const got = await stateRule(bar, kind, state, wake)
        await probe(null, 'restore')
        const hit = got.find((f) => f === `no ${n.name}` || f.startsWith(`${n.name} `))
        seen.push(`${n.name} ${how}: ${hit ?? '—'}`)
        if (hit === undefined) fails.push(`self-check: ${n.name} ${how} was not caught (${got.join('; ')})`)
      }
    }
    for (const how of ['extra', 'extra-input'] as const) {
      if (wake !== undefined) await wake()
      await probe(null, how)
      const got = await stateRule(bar, kind, state, wake)
      await probe(null, 'restore')
      const hit = got.find((f) => f.startsWith('unlisted control MB6 extra'))
      seen.push(`${how === 'extra' ? 'extra button' : 'extra textarea'}: ${hit ?? '—'}`)
      if (hit === undefined) fails.push(`self-check: an unlisted ${how === 'extra' ? 'button' : 'textarea'} was not caught (${got.join('; ')})`)
    }
    console.log(`MB-6 self-check ${kind}${state === undefined ? '' : ` ${state}`} ${String(width)}: ${seen.join(' | ')}`)
    return fails
  }

  /** The widths a state is measured at (MB-6 r4 (2)): the narrow side and its breakpoints, then 1024 and 1440. */
  const STATE_WIDTHS = [360, 399, 400, 511, 512, 519, 520, 600, 719, 720, 767, 768, 1023, 1024, 1139, 1140, 1279, 1280, 1440] as const
  const SCANNING = {
    state: 'indexing',
    run_id: 'run-mb6',
    full: false,
    started_at: 1_753_600_000,
    finished_at: null,
    roots: ['fixture'],
    current_root: 'fixture',
    current_item: 'Clover 클로버 (총4권)/Clover 클로버 1.zip',
    total: 96,
    done: 41,
    errors: 0,
    covers_total: 10,
    covers_done: 4,
    elapsed_ms: 12_400,
    eta_ms: 19_600,
    last_error: null,
  }

  test('(z3) @profile the states of the bars at the narrow widths: the account stays on screen and takes its press (MB-6 r4)', async ({
    browser,
  }) => {
    test.setTimeout(900_000)
    const fails: string[] = []
    const sweep = async (page: Page, where: string, kind: Kind, bar: () => ReturnType<Page['locator']>, wake?: () => Promise<void>) => {
      const state: State = where.includes(' held ') ? 'held' : where.includes('override') ? 'override' : undefined
      for (const width of STATE_WIDTHS) {
        await page.setViewportSize({ width, height: 900 })
        for (const f of await stateRule(bar(), kind, state, wake)) fails.push(`${where} ${String(width)}: ${f}`)
        // At 519, the width of the b1d28cd ruling's two checks, the table proves it fails item by item.
        if (width === 519) for (const f of await selfCheck(bar(), kind, state, wake)) fails.push(`${where} ${String(width)}: ${f}`)
      }
    }
    for (const user of ['alice', 'erin'] as const) {
      const context = await browser.newContext({ baseURL: BASE, viewport: { width: 400, height: 900 }, hasTouch: true, isMobile: true })
      const page = await context.newPage()
      await signIn(page, user)
      const { cloverSid, cloverBook } = await facts(page)
      // Scanning: the progress the library's bar draws while the scanner runs.
      await page.route('**/api/scan/status', (route) => route.fulfill({ json: SCANNING }))
      await page.goto('/')
      await expect(libraryHeader(page).getByText('42%')).toBeVisible()
      await sweep(page, `${user} scanning library`, 'library', () => libraryHeader(page))
      for (const width of [360, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        const line = await libraryHeader(page).evaluateAll((all) => {
          const b = all.find((el) => el.getBoundingClientRect().width > 0)
          const a = b?.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
          const p = [...(b?.querySelectorAll<HTMLElement>('div') ?? [])].find((x) => x.textContent?.trim() === '42%' && x.children.length === 1)
          if (b === undefined || a === undefined || p === undefined) return 'no progress'
          const r = p.getBoundingClientRect()
          const left = b.getBoundingClientRect().left + parseFloat(getComputedStyle(b).paddingLeft)
          return r.top >= a.bottom && Math.abs(r.left - left) <= 1 ? null : `progress at ${r.left.toFixed(0)},${r.top.toFixed(0)}`
        })
        if (line !== null) fails.push(`${user} scanning library ${String(width)}: ${line}`)
      }
      await page.goto(`/series/${cloverSid}`)
      await expect(libraryHeader(page).getByText('42%')).toBeVisible()
      await sweep(page, `${user} scanning series`, 'series', () => libraryHeader(page))
      await page.unroute('**/api/scan/status')
      // The viewer with the per-volume override chip and a long title.
      await page.route(`**/api/books/${cloverBook}`, async (route) => {
        const res = await route.fetch()
        const body = (await res.json()) as { prefs: { is_override: boolean }; series_name: string; name: string }
        body.prefs.is_override = true
        body.series_name = `${body.series_name} ${'가나다라마바사아자차카타파하'.repeat(4)}`
        body.name = `${body.name} ${'abcdefghij'.repeat(6)}`
        await route.fulfill({ response: res, json: body })
      })
      await openViewerDirect(page, cloverSid, cloverBook, 1)
      const bar = viewerTopBar(page)
      await expect(bar.locator('[data-role="viewer-override-chip"]')).toBeAttached()
      const wake = async () => {
        if ((await bar.getAttribute('data-visible')) === 'true') return
        const vb = await viewer(page).boundingBox()
        await page.touchscreen.tap((vb?.x ?? 0) + (vb?.width ?? 0) / 2, (vb?.y ?? 0) + (vb?.height ?? 0) / 2)
        await expect(bar).toHaveAttribute('data-visible', 'true')
      }
      await sweep(page, `${user} override+long title viewer`, 'viewer', () => bar, wake)
      await context.close()
    }

    // The logout's two waiting states, in the viewer and in the library (one 30 s limit each).
    for (const where of ['viewer', 'library'] as const) {
      const held = await heldWriteInLibrary(browser, true)
      const { page } = held
      if (where === 'viewer') {
        held.release()
        await held.context.close()
        const base = await otherUser(browser, 'bob')
        const { cloverSid, cloverBook } = await facts(base.page)
        await base.context.close()
        const context = await browser.newContext({ baseURL: BASE, viewport: { width: 400, height: 900 }, hasTouch: true, isMobile: true })
        const vp = await context.newPage()
        await signIn(vp, 'bob')
        const first = waitForProgressWrite(vp, cloverBook)
        await openViewerDirect(vp, cloverSid, cloverBook, 1)
        await first
        await vp.route(`**/api/books/${cloverBook}/progress`, () => new Promise<void>(() => undefined))
        await vp.keyboard.press('ArrowRight')
        const bar = viewerTopBar(vp)
        const wake = async () => {
          if ((await bar.getAttribute('data-visible')) === 'true') return
          const vb = await viewer(vp).boundingBox()
          await vp.touchscreen.tap((vb?.x ?? 0) + (vb?.width ?? 0) / 2, (vb?.y ?? 0) + (vb?.height ?? 0) / 2)
          await expect(bar).toHaveAttribute('data-visible', 'true')
        }
        await wake()
        await bar.getByRole('button', { name: '로그아웃', exact: true }).tap()
        await expect(bar.getByRole('button', { name: '저장 중…' })).toHaveAttribute('aria-disabled', 'true')
        await sweep(vp, 'bob saving viewer', 'viewer', () => bar, wake)
        await expect(bar.getByRole('button', { name: '저장 없이 로그아웃' })).toBeVisible({ timeout: 45_000 })
        await sweep(vp, 'bob held viewer', 'viewer', () => bar, wake)
        await context.close()
      } else {
        await held.logout.tap()
        await expect(held.nav.getByRole('button', { name: '저장 중…' })).toHaveAttribute('aria-disabled', 'true')
        await sweep(page, 'bob saving library', 'library', () => libraryHeader(page))
        await expect(held.nav.getByRole('button', { name: '저장 없이 로그아웃' })).toBeVisible({ timeout: 45_000 })
        await sweep(page, 'bob held library', 'library', () => libraryHeader(page))
        held.release()
        await held.context.close()
      }
    }
    console.log(`MB-6 states: ${String(STATE_WIDTHS.length)} widths, ${String(fails.length)} failures`)
    expect(fails).toEqual([])
  })

  test('(z4) @profile whatever the navigation holds, it cannot push the account (MB-6 r4 (1))', async ({ browser }) => {
    test.setTimeout(300_000)
    const fails: string[] = []
    const context = await browser.newContext({ baseURL: BASE, viewport: { width: 400, height: 900 }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    await signIn(page, 'alice')
    const { cloverSid } = await facts(page)
    const widen = async (how: 'dummy' | 'label') =>
      libraryHeader(page).evaluateAll((all, how) => {
        const b = all.find((el) => el.getBoundingClientRect().width > 0)
        const field = b?.querySelector('input[type="search"]')?.parentElement
        if (b === undefined || !field?.parentElement) return
        if (how === 'dummy') {
          const d = document.createElement('div')
          d.dataset.testid = 'wide-dummy'
          d.style.width = '600px'
          d.style.height = '20px'
          field.parentElement.insertBefore(d, field.nextSibling)
        } else {
          const back = [...b.querySelectorAll('button')].find((x) => x.textContent?.trim() === '라이브러리')
          if (back !== undefined) back.lastChild?.replaceWith(document.createTextNode('라이브러리로 돌아가기 — 아주 긴 복귀 버튼 글자'))
        }
      }, how)
    const check = async (where: string, kind: Kind) => {
      for (const f of await stateRule(libraryHeader(page), kind)) fails.push(`${where}: ${f}`)
      const clash = await libraryHeader(page).evaluateAll((all) => {
        const b = all.find((el) => el.getBoundingClientRect().width > 0)
        const a = b?.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
        const d = b?.querySelector('[data-testid="wide-dummy"]')?.getBoundingClientRect()
        if (a === undefined || d === undefined) return null
        return d.left < a.right - 1 && d.right > a.left + 1 && d.top < a.bottom - 1 && d.bottom > a.top + 1
          ? `the wide element overlaps the account (${d.left.toFixed(0)}–${d.right.toFixed(0)} vs ${a.left.toFixed(0)}–${a.right.toFixed(0)})`
          : null
      })
      if (clash !== null) fails.push(`${where}: ${clash}`)
    }
    for (const width of [360, 400, 768]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/')
      await expect(libraryHeader(page).getByTestId('header-account')).toBeVisible()
      await widen('dummy')
      await check(`library ${String(width)} + 600px element`, 'library')
    }
    for (const how of ['dummy', 'label'] as const) {
      await page.setViewportSize({ width: 512, height: 900 })
      await page.goto(`/series/${cloverSid}`)
      await expect(libraryHeader(page).getByTestId('header-account')).toBeVisible()
      await widen(how)
      await check(`series 512 + ${how === 'dummy' ? '600px element' : 'long 라이브러리 label'}`, 'series')
    }
    await context.close()
    console.log(`MB-6 push: ${String(fails.length)} failures`)
    expect(fails).toEqual([])
  })

  /**
   * Each breakpoint of the bars with an account at a fractional width (MB-6 r4): at N − 0.8 CSS px — what a
   * 125 % display scale gives — the bar is laid out as below N, at N as from N, so no width falls between the
   * two. A browser of its own at device scale 1.25, its window sized until the page is exactly that wide.
   */
  test('(z5) @profile at N − 0.8 px each bar is laid out as below N, at N as from N (MB-6 r4)', async ({ playwright }) => {
    test.setTimeout(300_000)
    const zoomed = await playwright.chromium.launch({ channel: 'chrome', args: ['--force-device-scale-factor=1.25', '--window-size=1400,900'] })
    // The project's `use` (Desktop Chrome) reaches this browser's contexts too; a null viewport takes none of its
    // scale factor or mobile flags, so they are unset here.
    const unset = { deviceScaleFactor: undefined, isMobile: undefined, hasTouch: undefined } as unknown as BrowserContextOptions
    const context = await zoomed.newContext({ ...unset, baseURL: BASE, viewport: null, locale: 'ko-KR', timezoneId: 'Asia/Seoul' })
    const page = await context.newPage()
    await signIn(page, 'alice')
    const { cloverSid, cloverBook } = await facts(page)
    const cdp = await context.newCDPSession(page)
    const { windowId } = await cdp.send('Browser.getWindowForTarget')
    const sizeTo = async (target: number) => {
      for (let w = Math.round(target) - 8; w <= Math.round(target) + 8; w++) {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: w, height: 900 } })
        await page.waitForTimeout(120)
        const cw = await page.evaluate(() => document.documentElement.getBoundingClientRect().width)
        if (Math.abs(cw - target) < 0.05) return cw
      }
      throw new Error(`no window makes the page ${String(target)} px wide`)
    }
    const measure = async (viewerBar: boolean) => {
      const bar = viewerBar ? viewerTopBar(page) : libraryHeader(page)
      if (viewerBar && (await bar.getAttribute('data-visible')) !== 'true') {
        await wakeChrome(page)
        await expect(bar).toHaveAttribute('data-visible', 'true')
      }
      return bar.evaluateAll((all) => {
        const b = all.find((el) => el.getBoundingClientRect().width > 0)
        const a = b?.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
        const sel = b?.querySelector('select')?.getBoundingClientRect()
        const field = b?.querySelector('input[type="search"]')?.parentElement?.getBoundingClientRect()
        const opts = [...(b?.querySelectorAll<HTMLElement>('[role="radiogroup"] .seg-opt') ?? [])]
        return {
          sortOnAccountRow: a !== undefined && sel !== undefined && sel.top < a.bottom && sel.bottom > a.top,
          searchBelow: a !== undefined && field !== undefined && field.top >= a.bottom,
          searchWidth: Math.round(field?.width ?? 0),
          namesDrawn: opts.length > 0 && opts.every((x) => parseFloat(getComputedStyle(x).fontSize) > 0),
          barDisplay: b === undefined ? '' : getComputedStyle(b).display,
        }
      })
    }
    const cases = [
      { n: 400, path: '/', viewer: false, key: 'searchWidth', below: 184, from: 220 },
      { n: 512, path: `/series/${cloverSid}`, viewer: false, key: 'searchBelow', below: true, from: false },
      { n: 720, path: '/', viewer: false, key: 'sortOnAccountRow', below: false, from: true },
      { n: 1140, path: `/series/${cloverSid}/books/${cloverBook}?page=1`, viewer: true, key: 'barDisplay', below: 'grid', from: 'flex' },
      { n: 1280, path: `/series/${cloverSid}`, viewer: false, key: 'sortOnAccountRow', below: false, from: true },
      { n: 1280, path: '/', viewer: false, key: 'namesDrawn', below: false, from: true },
    ] as const
    const fails: string[] = []
    const seen: string[] = []
    for (const c of cases) {
      await page.goto(c.path)
      await expect(page.getByTestId('header-account').first()).toBeAttached()
      for (const [target, want] of [
        [c.n - 0.8, c.below],
        [c.n, c.from],
      ] as const) {
        const width = await sizeTo(target)
        const value = (await measure(c.viewer))[c.key]
        seen.push(`${c.viewer ? 'viewer' : c.path === '/' ? 'library' : 'series'} ${width.toFixed(1)} ${c.key}=${String(value)}`)
        if (value !== want) fails.push(`${width.toFixed(1)} ${c.path}: ${c.key} is ${String(value)}, want ${String(want)}`)
      }
    }
    console.log(`MB-6 fractional: ${seen.join(' | ')}`)
    await context.close()
    await zoomed.close()
    expect(fails).toEqual([])
  })

  test('(z) @profile the account ends the first row of the library bar and the viewer bar at every width (MB-6 rule)', async ({
    browser,
  }) => {
    test.setTimeout(900_000)
    const fails: string[] = []
    const names: string[] = []
    for (const user of ['alice', 'bob', 'erin', 'frank'] as const) {
      for (const touch of [true, false]) {
        const widths = RULE_WIDTHS.filter((w) => (w < 768) === touch)
        const context = await browser.newContext({
          baseURL: BASE,
          viewport: { width: widths[0] ?? RULE_WIDTHS[0], height: 900 },
          ...(touch ? { hasTouch: true, isMobile: true } : {}),
        })
        const page = await context.newPage()
        await signIn(page, user)
        const { cloverSid, cloverBook } = await facts(page)
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 })
          await page.goto('/')
          await expect(libraryHeader(page).getByTestId('header-account')).toBeVisible()
          for (const f of await barRule(libraryHeader(page))) fails.push(`${user} ${String(width)} library: ${f}`)
          const lib = await nameRule(libraryHeader(page))
          names.push(`${user} ${String(width)} library ${lib.state} ${lib.width.toFixed(0)}`)
          fails.push(...labelFails(`${user} ${String(width)} library`, user, width, lib))
          if (width === 360) {
            const at = await libraryHeader(page).evaluate((h) =>
              ['라이브러리 탐색 열기', '시리즈 검색 (초성 가능)', '계정']
                .map((n) => h.querySelector(`[aria-label^="${n}"]`)?.getBoundingClientRect())
                .map((r) => (r === undefined ? '-' : [r.left, r.top, r.right, r.bottom].map((v) => v.toFixed(1)).join(',')))
                .join(' ; ') + ` ; header height ${h.getBoundingClientRect().height.toFixed(1)}`,
            )
            console.log(`MB-6 360 library ${user}: menu ; search ; account = ${at}`)
            const field = await libraryHeader(page).evaluate((h) => h.querySelector('input[type="search"]')?.parentElement?.getBoundingClientRect().width ?? 0)
            if (Math.abs(field - 184) > 1) fails.push(`${user} 360 library: the search field is ${field.toFixed(1)}px, not 184`)
          }
          if (user === 'alice' || user === 'bob') {
            await page.goto(`/series/${cloverSid}`)
            await expect(libraryHeader(page).getByRole('button', { name: '라이브러리', exact: true })).toBeVisible()
            const series = await barRule(libraryHeader(page), false)
            for (const f of series) fails.push(`${user} ${String(width)} series: ${f}`)
            const own = await libraryHeader(page).evaluate((h) => {
              const sf = h.querySelector('input[type="search"]')?.parentElement?.getBoundingClientRect()
              const ar = h.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
              const cs = getComputedStyle(h)
              const inner = h.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
              if (sf === undefined || ar === undefined || sf.top < ar.bottom) return null
              if (Math.abs(sf.width - inner) > 1) return `search on a row of its own is ${sf.width.toFixed(0)} of ${inner.toFixed(0)}px`
              // ...and it is there only because the first row has no room for its minimum beside the account at its smallest.
              const gap = parseFloat(cs.columnGap) || 0
              const firstEnd = Math.max(
                ...[...h.querySelectorAll('button')]
                  .filter((x) => !(h.querySelector('[data-testid="header-account"]')?.contains(x) ?? false))
                  .map((x) => x.getBoundingClientRect())
                  .filter((r) => r.width > 0 && r.top < ar.bottom && r.bottom > ar.top)
                  .map((r) => r.right),
              )
              const name = h.querySelector('[data-testid="self-name"]')?.getBoundingClientRect().width ?? 0
              const room = ar.left + name - firstEnd - gap
              const min = parseFloat(getComputedStyle(h.querySelector('input[type="search"]')?.parentElement ?? h).minWidth) || 0
              return room >= min + gap ? `search on a row of its own while the first row has ${room.toFixed(0)}px (minimum ${min.toFixed(0)})` : null
            })
            if (own !== null) fails.push(`${user} ${String(width)} series: ${own}`)
            if (user === 'alice') {
              const where = await libraryHeader(page).evaluate((h) => {
                const box = h.querySelector('select[name="sort"]')?.getBoundingClientRect()
                const acct = h.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
                return `header ${h.getBoundingClientRect().height.toFixed(0)}px, account top ${acct?.top.toFixed(0) ?? '-'}, sort top ${box?.top.toFixed(0) ?? '-'}`
              })
              console.log(`MB-6 series ${String(width)}: ${where}`)
            }
            const rows = (await barRule(libraryHeader(page))).filter((f) => f.startsWith('adds a row'))
            if (rows.length > 0) {
              const at = await libraryHeader(page).evaluate((h) =>
                ['라이브러리 탐색 열기', '라이브러리', '시리즈 검색 (초성 가능)', '계정']
                  .map((n) => h.querySelector(`[aria-label^="${n}"]`) ?? [...h.querySelectorAll('button')].find((x) => x.textContent?.trim() === n))
                  .map((e) => e?.getBoundingClientRect())
                  .map((r) => (r === undefined ? '-' : [r.left, r.top, r.right, r.bottom].map((v) => v.toFixed(0)).join(',')))
                  .join(' ; '),
              )
              console.log(`MB-6 series rows ${user} ${String(width)}: ${rows.join(' ')} — menu ; 라이브러리 ; search ; account = ${at}`)
            }
            const sn = await nameRule(libraryHeader(page))
            names.push(`${user} ${String(width)} series ${sn.state} ${sn.width.toFixed(0)}`)
            fails.push(...labelFails(`${user} ${String(width)} series`, user, width, sn))
          }
          await openViewerDirect(page, cloverSid, cloverBook, 1)
          const bar = viewerTopBar(page)
          if (touch && width === widths[widths.length - 1] && (user === 'alice' || user === 'bob')) {
            // Between the table's widths, where a series screen changes how it rows (MB-6 r3).
            for (const extra of [480, 511, 512, 519]) {
              await page.setViewportSize({ width: extra, height: 900 })
              await page.goto(`/series/${cloverSid}`)
              await expect(libraryHeader(page).getByRole('button', { name: '라이브러리', exact: true })).toBeVisible()
              for (const f of await barRule(libraryHeader(page), false)) fails.push(`${user} ${String(extra)} series: ${f}`)
              const sx = await nameRule(libraryHeader(page))
              if (sx.fail !== null) fails.push(`${user} ${String(extra)} series: ${sx.fail}`)
            }
            await page.setViewportSize({ width, height: 900 })
            await openViewerDirect(page, cloverSid, cloverBook, 1)
          }
          if (touch) {
            const box = await viewer(page).boundingBox()
            await page.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
          } else await wakeChrome(page)
          await expect(bar).toHaveAttribute('data-visible', 'true')
          for (const f of await barRule(bar)) fails.push(`${user} ${String(width)} viewer: ${f}`)
          const vn = await nameRule(bar)
          names.push(`${user} ${String(width)} viewer ${vn.state} ${vn.width.toFixed(0)}`)
          fails.push(...labelFails(`${user} ${String(width)} viewer`, user, width, vn))
        }
        await context.close()
      }
    }
    console.log(`MB-6 label states: ${names.join(' | ')}`)
    expect(fails).toEqual([])
  })

  /**
   * The account area at the right end of a top bar (MB-6): on screen, at the bar's
   * right, on one line, and over none of the bar's other controls; the logout whole
   * and on screen. `notice` allows the stalled notice, which lies over the content
   * below the bar by design.
   */
  async function headerHolds(page: Page, bar: ReturnType<Page['locator']>, where: string, notice = false): Promise<void> {
    const r = await bar.evaluateAll((all, transient) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const area = b?.querySelector('[data-testid="header-account"]')
      if (b === undefined || area === null || area === undefined) return null
      const box = b.getBoundingClientRect()
      const a = area.getBoundingClientRect()
      const button = area.querySelector('form[action$="/api/auth/logout"] button')?.getBoundingClientRect()
      const name = area.querySelector('[data-testid="self-name"]')
      const picture = area.querySelector('[data-avatar]')?.getBoundingClientRect()
      if (button === undefined) return null
      const nameBox = name?.getBoundingClientRect()
      const nameDrawn = nameBox !== undefined && nameBox.width > 2
      const others = [...b.querySelectorAll('input, select, button, [role="radiogroup"], [role="group"]')]
        .filter((el) => !area.contains(el) && !el.contains(area) && el.getBoundingClientRect().width > 0)
        .map((el) => el.getBoundingClientRect())
      const overlaps = others.filter((o) => o.left < a.right - 1 && o.right > a.left + 1 && o.top < a.bottom - 1 && o.bottom > a.top + 1)
      // The bar without the account: same height, so the account only took room a row already had.
      const withIt = box.height
      const display = (area as HTMLElement).style.display
      ;(area as HTMLElement).style.display = 'none'
      const without = b.getBoundingClientRect().height
      ;(area as HTMLElement).style.display = display
      return {
        addsNoRow:
          transient || Math.abs(withIt - without) <= 1
            ? true
            : `${String(withIt)} vs ${String(without)} without it; children ${[...b.querySelectorAll(':scope > *, :scope > * > *')]
                .map((c) => c.getBoundingClientRect())
                .filter((r) => r.width > 0)
                .map((r) => [r.left, r.top, r.width, r.height].map((v) => v.toFixed(0)).join(','))
                .join(' ; ')}`,
        onScreen: a.left >= -1 && a.right <= window.innerWidth + 1,
        atRight: box.right - a.right <= 24,
        buttonWhole: button.left >= a.left - 1 && button.right <= window.innerWidth + 1 && button.bottom <= window.innerHeight && button.width >= 36,
        oneLine:
          (picture === undefined || (Math.abs(picture.top + picture.height / 2 - (button.top + button.height / 2)) <= 2)) &&
          (!nameDrawn || (name !== null && name.getClientRects().length === 1 && nameBox.height <= 24)),
        nameInside: !nameDrawn || (nameBox.left >= a.left - 1 && nameBox.right <= button.left + 1),
        overlapsNothing:
          overlaps.length === 0 ||
          `area ${[a.left, a.top, a.right, a.bottom].map((v) => v.toFixed(0)).join(',')} over ${overlaps.map((o) => [o.left, o.top, o.right, o.bottom].map((v) => v.toFixed(0)).join(',')).join(' ; ')}`,
      }
    }, notice)
    expect(r, where).toEqual({ addsNoRow: true, onScreen: true, atRight: true, buttonWhole: true, oneLine: true, nameInside: true, overlapsNothing: true })
    void page
  }

  /** Neither the sub nor its first characters in the area's text, title, aria-label or description. */
  async function noSubIn(area: ReturnType<Page['locator']>, sub: string, where: string): Promise<void> {
    const all = await area.evaluate((el) => {
      const parts = [el.textContent ?? '']
      for (const n of [el, ...el.querySelectorAll('*')]) {
        for (const k of ['title', 'aria-label', 'alt']) parts.push(n.getAttribute(k) ?? '')
        for (const id of (n.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)) {
          parts.push(document.getElementById(id)?.textContent ?? '')
        }
      }
      return parts.join('\n')
    })
    expect(all.includes(sub) || all.includes(sub.slice(0, 8)), `${where}: no id`).toBe(false)
  }

  /** Where the account sits and how tall its bar is, to the pixel: what a logout's waiting states must not move. */
  async function accountSpot(bar: ReturnType<Page['locator']>): Promise<{ top: number; right: number; height: number } | null> {
    return bar.evaluateAll((all) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const a = b?.querySelector('[data-testid="header-account"]')?.getBoundingClientRect()
      if (b === undefined || a === undefined) return null
      return { top: Math.round(a.top), right: Math.round(a.right), height: Math.round(b.getBoundingClientRect().height) }
    })
  }

  /**
   * The bar's drawn controls outside the account whose centre a press would not reach (something lies over them).
   * It sees only what is drawn; that the bar's controls are all there is `stateRule`'s, from `NEEDS`.
   */
  async function missedControls(bar: ReturnType<Page['locator']>): Promise<string[]> {
    return bar.evaluateAll((all) => {
      const b = all.find((el) => el.getBoundingClientRect().width > 0)
      const area = b?.querySelector('[data-testid="header-account"]')
      if (b === undefined) return ['no bar']
      return [...b.querySelectorAll('input, select, button, [role="radiogroup"] label')]
        .filter((el) => {
          const r = el.getBoundingClientRect()
          // A seg option's radio is visually hidden (1 px): the label around it is what takes the press.
          return !(area?.contains(el) ?? false) && r.width >= 8 && r.height >= 8
        })
        .filter((el) => {
          const r = el.getBoundingClientRect()
          const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return at === null || !el.contains(at)
        })
        .map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim() || el.outerHTML.slice(0, 60))
    })
  }

  async function centreHits(page: Page, label: string): Promise<boolean> {
    return page.evaluate((label) => {
      const button = [...document.querySelectorAll('button')].find(
        (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label,
      )
      const r = button?.getBoundingClientRect()
      const at = r === undefined ? null : document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return button !== undefined && at !== null && button.contains(at)
    }, label)
  }
})

// Step 8 of e2e-oidc.sh, but for the first: a server with opds.enabled.
appTokenCases({ signIn, basePath: BASE_PATH, keep: (value) => {
  appendFileSync(env('SHELF_E2E_OPDS_VALUES'), `${value}\n`)
}, shotPath })

// Step 7 of e2e-oidc.sh only: a server with signup requests and login methods on.
signupApprovalCases()
