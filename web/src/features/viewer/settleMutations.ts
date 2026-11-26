import type { MutationFilters, QueryClient } from '@tanstack/react-query'

import { SAVE_PROGRESS_MUTATION_KEY } from '../../api/queries'

/**
 * Waits for the writes in flight, failed or not. Past the limit it says so
 * instead of giving up: the caller asks the reader. The limit sits far above the
 * 5 s SQLite write wait (internal/userdata/open.go).
 */
export const SETTLE_LIMIT_MS = 30_000

export type Settled = 'settled' | 'timeout'

export async function settleMutations(
  client: QueryClient,
  limitMs = SETTLE_LIMIT_MS,
  filters?: MutationFilters,
): Promise<Settled> {
  const until = Date.now() + limitMs
  do {
    await new Promise((resolve) => setTimeout(resolve, 25))
  } while (client.isMutating(filters) > 0 && Date.now() < until)
  return client.isMutating(filters) > 0 ? 'timeout' : 'settled'
}

/**
 * The page writes alone, for a caller with none of its own left to send: what
 * a logout from the library would cut off. With none in flight it answers at
 * once, so a logout with nothing to save posts on the click.
 */
export function settleWrites(client: QueryClient, limitMs = SETTLE_LIMIT_MS): Promise<Settled> {
  const pageWrites: MutationFilters = { mutationKey: SAVE_PROGRESS_MUTATION_KEY }
  return client.isMutating(pageWrites) === 0
    ? Promise.resolve('settled')
    : settleMutations(client, limitMs, pageWrites)
}
