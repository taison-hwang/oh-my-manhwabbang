import type { QueryClient } from '@tanstack/react-query'

/**
 * Waits for the writes in flight, failed or not. The bound is a hung server's
 * escape hatch and sits far above the 5 s SQLite write wait
 * (internal/userdata/open.go), so a slow write is awaited, not abandoned.
 */
export const SETTLE_LIMIT_MS = 30_000

export async function settleMutations(client: QueryClient, limitMs = SETTLE_LIMIT_MS): Promise<void> {
  const until = Date.now() + limitMs
  do {
    await new Promise((resolve) => setTimeout(resolve, 25))
  } while (client.isMutating() > 0 && Date.now() < until)
}
