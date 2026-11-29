/**
 * Signup approval end to end (docs/service-plan/signup-approval.md SG-21, SG-23,
 * SG-11): the real binary with `signup_requests` and `login_methods` on, the fake
 * uni-auth's own sign-up form for people new to it, and Chromium. 14-oidc.spec.ts
 * registers these cases under `@signup`; step 7 of scripts/e2e/e2e-oidc.sh runs
 * them on their own server: first every case but `@signup-restart`, then it
 * restarts the server on the same data directory, then that case. Steps 5 and 6
 * leave them out.
 *
 * Nothing is written to the databases here and no step is taken by an API call
 * the screens would not make: every sign-up, request, decision and hide goes
 * through the pages a person uses.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'

import { expect, expectConsoleError, openSettings, test } from './shelf'

function env(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set; run this spec through scripts/e2e/e2e-oidc.sh`)
  }
  return value
}

// Read when a case runs: steps 5 and 6 load this module too, without these.
const BASE = (): string => env('PLAYWRIGHT_BASE_URL')
const ISSUER = (): string => env('SHELF_E2E_OIDC_ISSUER')
// Written by the first pass, read by the `@signup-restart` pass after the server restart.
const FACTS = (): string => env('SHELF_E2E_SIGNUP_FACTS')

type Applicant = 'first' | 'second' | 'third'
/**
 * Who signs up at the fake uni-auth during the round. The script owns the values
 * because it searches server.log for them afterwards (SG-17).
 */
function applicant(who: Applicant): { name: string; email: string } {
  return (JSON.parse(env('SHELF_E2E_SIGNUP_APPLICANTS')) as Record<Applicant, { name: string; email: string }>)[who]
}

interface Facts {
  first: string
  second: string
  third: string
}

const RECEIVED = '가입 신청이 도착했습니다'
const APPROVED = '이 서재 이용 신청이 승인되었습니다'

interface FakeEvent {
  endpoint: string
  prompt?: string
  outcome: string
  sub?: string
  idp_hint?: string
}

async function fakeEvents(): Promise<FakeEvent[]> {
  return (await (await fetch(`${ISSUER()}/_fake/events`)).json()) as FakeEvent[]
}

/** The server's own pages answer 401/403 (E-74 §2.18), which Chrome logs. */
function declareServerPages(page: Page): void {
  expectConsoleError(page, /status of 40[13]/, "the server's sign-in and signup pages answer 401/403")
}

async function newPage(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: BASE(),
    locale: 'ko-KR',
    viewport: { width: 1440, height: 900 },
  })
  return { context, page: await context.newPage() }
}

async function backInBooks(page: Page): Promise<void> {
  await page.waitForURL((url) => url.origin === new URL(BASE()).origin && !url.pathname.startsWith('/api/'))
}

/** The sign-in page's 이메일로 로그인, then the fake's button for `label` when it asks. */
async function signIn(page: Page, label: 'alice' | 'bob'): Promise<void> {
  await page.goto('/')
  await page.getByRole('link', { name: '이메일로 로그인' }).click()
  await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()
  await page.getByRole('button', { name: `${label}로 로그인` }).click()
  await backInBooks(page)
  await expect(page.getByTestId('header-account')).toBeVisible()
}

/** A person new to uni-auth: 처음이신가요? → the fake's sign-up → books' 이용 신청 → the waiting page. Returns the new sub. */
async function signUpAndApply(page: Page, who: Applicant): Promise<string> {
  await page.goto('/')
  await page.getByRole('link', { name: '처음이신가요? 가입하고 이용 신청하기' }).click()
  await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()
  await page.getByLabel('이름').fill(applicant(who).name)
  await page.getByLabel('이메일').fill(applicant(who).email)
  await page.getByRole('button', { name: '가입하고 로그인' }).click()
  await expect(page.getByText('이 서재 이용을 신청하시겠습니까?')).toBeVisible()
  const sub = (await page.locator('code.sub').textContent()) ?? ''
  expect(sub, 'the request page shows the new sub').toMatch(/^[0-9a-f-]{36}$/)
  await expectNoProfile(page, who)
  await page.getByRole('link', { name: '이용 신청' }).click()
  await expect(page.getByText('이용 신청을 보냈습니다.')).toBeVisible()
  await expect(page.locator('code.sub')).toHaveText(sub)
  await expect(page.getByRole('link', { name: '상태 다시 확인' })).toBeVisible()
  await expectNoProfile(page, who)
  return sub
}

/** SG-17: the request, waiting and rejection pages carry the sub only. */
async function expectNoProfile(page: Page, who: Applicant): Promise<void> {
  const html = await page.content()
  expect(html, 'no applicant email on the page').not.toContain(applicant(who).email)
  expect(html, 'no applicant name on the page').not.toContain(applicant(who).name)
  expect(html, 'no picture address on the page').not.toContain('/_fake/picture/')
}

function bell(page: Page): Locator {
  return page.getByRole('button', { name: /^알림/ })
}

async function openList(page: Page): Promise<Locator> {
  if ((await bell(page).getAttribute('aria-expanded')) !== 'true') await bell(page).click()
  const list = page.getByRole('list', { name: '알림 목록' })
  await expect(list.or(page.getByText('알림이 없습니다')).first()).toBeVisible()
  return list
}

async function closeList(page: Page): Promise<void> {
  if ((await bell(page).getAttribute('aria-expanded')) === 'true') await bell(page).click()
}

function notification(list: Locator, sub: string): Locator {
  return list.getByRole('listitem').filter({ hasText: sub })
}

function settingsDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: '설정' })
}

function signupRow(page: Page, sub: string): Locator {
  return settingsDialog(page)
    .getByRole('list', { name: '가입 신청 목록' })
    .getByRole('listitem')
    .filter({ has: page.locator('code', { hasText: sub }) })
}

/** Presses `button` on the row; when the server asks for a fresh sign-in, does it as alice and presses again. */
async function decide(page: Page, sub: string, button: '승인' | '거절' | '거절 해제'): Promise<void> {
  const answer = page.waitForResponse((r) => r.url().includes(`/api/signups/${sub}`) && r.request().method() !== 'GET')
  await signupRow(page, sub).getByRole('button', { name: button, exact: true }).click()
  if ((await answer).status() !== 403) return
  const dialog = page.getByRole('dialog', { name: '다시 로그인' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '다시 로그인' }).click()
  await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()
  await page.getByRole('button', { name: 'alice로 로그인' }).click()
  await backInBooks(page)
  await openSettings(page)
  const again = page.waitForResponse((r) => r.url().includes(`/api/signups/${sub}`) && r.request().method() !== 'GET')
  await signupRow(page, sub).getByRole('button', { name: button, exact: true }).click()
  expect((await again).ok(), `${button} right after the re-authentication`).toBe(true)
}

/** Registers the cases; 14-oidc.spec.ts calls this once, inside its serial file. */
export function signupApprovalCases(): void {
  test.describe('@signup signup approval (SG-21, SG-23, SG-11)', () => {
    test('(a) SG-23 the sign-in page lists the methods in order; a social button carries its hint, email none', async ({
      page,
    }) => {
      declareServerPages(page)
      await page.goto('/')
      const links = await page.locator('main a.button').allTextContents()
      expect(links).toEqual([
        'Google로 계속',
        '카카오로 계속',
        '이메일로 로그인',
        '다른 방법으로 로그인',
        '처음이신가요? 가입하고 이용 신청하기',
        '다시 시작',
      ])

      let before = (await fakeEvents()).length
      await page.getByRole('link', { name: 'Google로 계속' }).click()
      await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()
      expect((await fakeEvents()).slice(before)).toEqual([
        { endpoint: 'authorize', outcome: 'page', idp_hint: 'google' },
      ])

      await page.goto('/')
      before = (await fakeEvents()).length
      await page.getByRole('link', { name: '이메일로 로그인' }).click()
      await expect(page.getByRole('heading', { name: 'fake uni-auth' })).toBeVisible()
      expect((await fakeEvents()).slice(before)).toEqual([{ endpoint: 'authorize', outcome: 'page' }])
    })

    test('(b) SG-21 a new person signs up, requests, is approved by an admin through the notification, and gets in', async ({
      page,
      browser,
    }) => {
      expectConsoleError(page, /status of 403/, 'the first decision after signing in asks for a fresh sign-in')
      const first = await newPage(browser)
      declareServerPages(first.page)
      const sub = await signUpAndApply(first.page, 'first')

      // The admin signs in: one unread notification, and selecting it opens 가입 신청 on that request.
      declareServerPages(page)
      await signIn(page, 'alice')
      await expect(bell(page)).toHaveAccessibleName('알림 1개 읽지 않음')
      await expect(page.getByTestId('notification-badge')).toHaveText('1')
      const list = await openList(page)
      await expect(notification(list, sub)).toContainText(RECEIVED)
      await expect(notification(list, sub)).toContainText('대기 중')
      await notification(list, sub).getByRole('button').first().click()
      await expect(settingsDialog(page)).toBeVisible()
      await expect(signupRow(page, sub)).toHaveAttribute('aria-current', 'true')
      await expect(signupRow(page, sub).getByTestId('signup-email')).toContainText(applicant('first').email)

      // A first sign-in is no re-authentication (E-74 §2.9): the approval goes through the fresh sign-in.
      const reauthBefore = (await fakeEvents()).length
      await decide(page, sub, '승인')
      expect(
        (await fakeEvents()).slice(reauthBefore).some((e) => e.prompt === 'login' && e.outcome === 'page'),
        'the approval asked uni-auth for a fresh sign-in (prompt=login)',
      ).toBe(true)
      await expect(signupRow(page, sub)).toContainText('승인됨')
      await expect(signupRow(page, sub).getByRole('button', { name: '승인' })).toHaveCount(0)
      await expect(signupRow(page, sub).getByTestId('signup-email')).toHaveCount(0)

      // The applicant checks again: in, and the library's notifications say 승인됨, which goes to the first screen.
      await first.page.getByRole('link', { name: '상태 다시 확인' }).click()
      await backInBooks(first.page)
      await expect(first.page.getByTestId('header-account')).toBeVisible()
      await expect(bell(first.page)).toHaveAccessibleName('알림 1개 읽지 않음')
      const own = await openList(first.page)
      await expect(own.getByRole('listitem')).toHaveCount(1)
      await expect(notification(own, sub)).toContainText(APPROVED)
      await closeList(first.page)
      const series = await first.page.evaluate(async () => {
        const body = (await (await fetch('/api/series?limit=1')).json()) as {
          items: { id: string }[]
        }
        return body.items[0]?.id ?? ''
      })
      await first.page.goto(`/series/${series}`)
      await notification(await openList(first.page), sub)
        .getByRole('button')
        .first()
        .click()
      await expect(first.page).toHaveURL(`${BASE()}/`)
      const status = await first.page.evaluate(async () => (await (await fetch('/api/auth/status')).json()) as unknown)
      expect(status, 'the approved applicant is a member with a session').toMatchObject({
        authenticated: true,
        user: { sub, is_admin: false },
      })
      await first.context.close()

      const facts: Partial<Facts> = { first: sub }
      writeFileSync(FACTS(), JSON.stringify(facts))
    })

    test('(c) SG-21 a second applicant is rejected: the rejection page, no reason, no new request, API 401; cleared, the next visit asks again', async ({
      page,
      browser,
    }) => {
      const facts = JSON.parse(readFileSync(FACTS(), 'utf8')) as Partial<Facts>
      const second = await newPage(browser)
      declareServerPages(second.page)
      const sub = await signUpAndApply(second.page, 'second')

      declareServerPages(page)
      await signIn(page, 'alice')
      const list = await openList(page)
      await notification(list, sub).getByRole('button').first().click()
      await expect(signupRow(page, sub)).toHaveAttribute('aria-current', 'true')
      await decide(page, sub, '거절')
      await expect(signupRow(page, sub)).toContainText('거절됨')
      await expect(signupRow(page, sub).getByTestId('signup-email')).toHaveCount(0)

      await second.page.getByRole('link', { name: '상태 다시 확인' }).click()
      await expect(second.page.getByRole('alert')).toHaveText('관리자가 이 서재 이용 신청을 받아들이지 않았습니다.')
      await expect(second.page.locator('main a.button, main button')).toHaveCount(0)
      await expect(second.page.getByText('사유')).toHaveCount(0)
      await expectNoProfile(second.page, 'second')
      const api = await second.page.evaluate(async () => {
        const series = await fetch('/api/series')
        const status = (await (await fetch('/api/auth/status')).json()) as {
          authenticated: boolean
        }
        return { series: series.status, authenticated: status.authenticated }
      })
      expect(api, 'a rejected applicant has no session').toEqual({
        series: 401,
        authenticated: false,
      })

      // The admin clears the rejection; on the next visit the same person is asked to request again.
      await decide(page, sub, '거절 해제')
      await expect(signupRow(page, sub)).toHaveCount(0)
      // ui-spec §8.8 (SGI-4D): the cleared rejection's notification keeps reading as the decision it ended with.
      await page.keyboard.press('Escape')
      await expect(settingsDialog(page)).toHaveCount(0)
      const after = await openList(page)
      await expect(notification(after, sub)).toContainText('처리됨 — 거절')
      await notification(after, sub).getByRole('button').first().click()
      await expect(settingsDialog(page).getByText('이 신청은 더 이상 없습니다')).toBeVisible()
      await second.page.goto('/')
      await second.page.getByRole('link', { name: '이메일로 로그인' }).click()
      await expect(second.page.getByText('이 서재 이용을 신청하시겠습니까?')).toBeVisible()
      await expect(second.page.locator('code.sub')).toHaveText(sub)
      await second.context.close()

      writeFileSync(FACTS(), JSON.stringify({ ...facts, second: sub }))
    })

    test('(d) SG-11 a hide leaves this admin’s list only: the other admin’s list and count, and the request, stay', async ({
      page,
      browser,
    }) => {
      const facts = JSON.parse(readFileSync(FACTS(), 'utf8')) as Partial<Facts>
      const third = await newPage(browser)
      declareServerPages(third.page)
      const sub = await signUpAndApply(third.page, 'third')
      await third.context.close()

      declareServerPages(page)
      await signIn(page, 'alice')
      await expect(bell(page)).toHaveAccessibleName('알림 1개 읽지 않음')
      const list = await openList(page)
      await expect(notification(list, sub)).toBeVisible()
      const hide = page.waitForResponse(
        (r) => r.url().includes('/api/notifications/') && r.request().method() === 'DELETE',
      )
      await notification(list, sub)
        .getByRole('button', { name: `${RECEIVED} ${sub} 숨기기` })
        .click()
      expect((await hide).status()).toBe(204)
      await expect(notification(list, sub)).toHaveCount(0)
      for (const kept of [facts.first ?? '', facts.second ?? '']) await expect(notification(list, kept)).toBeVisible()
      await closeList(page)
      await page.reload()
      await expect(bell(page)).toHaveAccessibleName('알림')
      await expect(notification(await openList(page), sub)).toHaveCount(0)

      const bob = await newPage(browser)
      declareServerPages(bob.page)
      await signIn(bob.page, 'bob')
      await expect(bell(bob.page), "alice's hide leaves bob's count").toHaveAccessibleName('알림 1개 읽지 않음')
      const bobs = await openList(bob.page)
      await expect(notification(bobs, sub)).toContainText('대기 중')
      await expect(bobs.getByRole('listitem')).toHaveCount(3)
      await closeList(bob.page)
      await openSettings(bob.page)
      await expect(
        signupRow(bob.page, sub).getByRole('button', { name: '승인' }),
        'the request is still pending',
      ).toBeVisible()
      await bob.context.close()

      writeFileSync(FACTS(), JSON.stringify({ ...facts, third: sub }))
    })

    test('(e) @signup-restart after a server restart the hide holds for alice and bob still has the notification', async ({
      page,
      browser,
    }) => {
      const facts = JSON.parse(readFileSync(FACTS(), 'utf8')) as Facts
      declareServerPages(page)
      await signIn(page, 'alice')
      const list = await openList(page)
      await expect(notification(list, facts.first)).toBeVisible()
      await expect(notification(list, facts.second)).toBeVisible()
      await expect(notification(list, facts.third)).toHaveCount(0)

      const bob = await newPage(browser)
      declareServerPages(bob.page)
      await signIn(bob.page, 'bob')
      const bobs = await openList(bob.page)
      await expect(notification(bobs, facts.third)).toContainText('대기 중')
      await expect(bobs.getByRole('listitem')).toHaveCount(3)
      await bob.context.close()
    })
  })
}
