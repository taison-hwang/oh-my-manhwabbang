import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { settleMutations, settleWrites } from './settleMutations'

afterEach(() => {
  vi.useRealTimers()
})

describe('settleMutations', () => {
  it('outwaits a 4.4 s write, the slow-lock case the logout used to cut off at 3 s', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    const write = client
      .getMutationCache()
      .build(client, { mutationFn: () => new Promise<void>((resolve) => setTimeout(resolve, 4400)) })
      .execute(undefined)
    let settled = false
    void settleMutations(client).then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(3100)
    expect(settled, 'still waiting past the old 3 s bound').toBe(false)
    await vi.advanceTimersByTimeAsync(1500)
    await write
    expect(settled).toBe(true)
  })

  it('settles when the write fails', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    const write = client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(new Error('500')) })
      .execute(undefined)
      .catch(() => undefined)
    const done = settleMutations(client)
    await vi.advanceTimersByTimeAsync(100)
    await write
    await expect(done).resolves.toBe('settled')
  })

  it('says timeout at the limit when the server never answers', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    void client
      .getMutationCache()
      .build(client, { mutationFn: () => new Promise<void>(() => undefined) })
      .execute(undefined)
    const done = settleMutations(client, 1000)
    await vi.advanceTimersByTimeAsync(1100)
    await expect(done).resolves.toBe('timeout')
  })
})

describe('settleWrites', () => {
  it('answers settled at once with no write in flight, without waiting a tick', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    await expect(settleWrites(client)).resolves.toBe('settled')
  })

  it('waits for a write in flight like settleMutations, and says timeout past the limit', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    let land: () => void = () => undefined
    const write = client
      .getMutationCache()
      .build(client, { mutationFn: () => new Promise<void>((resolve) => (land = resolve)) })
      .execute(undefined)
    let result: string | null = null
    void settleWrites(client).then((r) => (result = r))
    await vi.advanceTimersByTimeAsync(1000)
    expect(result, 'still waiting').toBeNull()
    await vi.advanceTimersByTimeAsync(29_100)
    expect(result).toBe('timeout')
    void settleWrites(client).then((r) => (result = r))
    land()
    await write
    await vi.advanceTimersByTimeAsync(100)
    expect(result).toBe('settled')
  })
})
