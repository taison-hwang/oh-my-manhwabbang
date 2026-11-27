import { User } from 'lucide-react'
import { useState } from 'react'

import { cn } from '../../lib/cn'

/**
 * Ramp steps, not theme-flipping inks: the chip is its own ground, so the pair
 * has to read the same on the light and the dark sidebar.
 */
export const AVATAR_TONES = [
  'bg-accent-200 text-accent-800',
  'bg-accent-300 text-accent-900',
  'bg-neutral-200 text-neutral-700',
  'bg-neutral-400 text-neutral-900',
  'bg-accent-100 text-accent-700',
  'bg-neutral-300 text-neutral-800',
] as const

export type AvatarTone = (typeof AVATAR_TONES)[number]

/**
 * FNV-1a over the whole sub. uni-auth subs are UUIDv7 and share their leading
 * (time) characters, so anything that reads only the start would paint every
 * account the same.
 */
export function avatarTone(sub: string): AvatarTone {
  let h = 0x811c9dc5
  for (let i = 0; i < sub.length; i++) {
    h ^= sub.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return AVATAR_TONES[(h >>> 0) % AVATAR_TONES.length] ?? AVATAR_TONES[0]
}

/** Only a path on this origin: CSP and E-80 allow no picture from anywhere else. */
function sameOriginPath(src: string | undefined): src is string {
  return src !== undefined && /^\/(?![/\\])/.test(src)
}

/**
 * The picture of an account: the stored one at `src` (ruling E-80), drawn over
 * the default — a person glyph on a tone chosen from the sub — and hidden until
 * it has loaded, so a missing or broken picture leaves the default in the same
 * box. `label` names it for assistive technology when no text beside it does.
 */
export function Avatar({
  sub,
  size = 24,
  label,
  src,
}: {
  sub: string
  size?: 24 | 28
  label?: string
  src?: string | undefined
}) {
  const [loaded, setLoaded] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const named = label !== undefined
  return (
    <span
      data-avatar=""
      role={named ? 'img' : undefined}
      aria-label={label}
      aria-hidden={named ? undefined : true}
      title={label}
      className={cn(
        'relative inline-flex flex-none items-center justify-center overflow-hidden rounded-full',
        size === 24 ? 'h-6 w-6' : 'h-7 w-7',
        avatarTone(sub),
      )}
    >
      <User size={size === 24 ? 14 : 16} aria-hidden={true} />
      {sameOriginPath(src) && failed !== src && (
        <img
          key={src}
          src={src}
          alt=""
          className={cn('absolute inset-0 h-full w-full object-cover', loaded !== src && 'opacity-0')}
          onLoad={() => {
            setLoaded(src)
          }}
          onError={() => {
            setFailed(src)
          }}
        />
      )}
    </span>
  )
}
