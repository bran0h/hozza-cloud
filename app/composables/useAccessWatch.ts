import { withTimeout } from '~/utils/withTimeout'

/** Often enough to catch a revoke while someone reads, cheap enough to ignore. */
export const ACCESS_POLL_MS = 10_000

/** Shorter than the interval, so probes can never pile up on a stalled network. */
const PROBE_TIMEOUT_MS = 8_000

interface AccessProbe {
  ok: boolean
  permission: string | null
}

interface Options {
  /** The probe URL for what is on screen, or null when there is nothing to watch. */
  endpoint: () => string | null
  /** What the page believes its permission is, so a downgrade can be noticed. */
  permission?: () => string | null
  /** Called when access survives but the permission changed under us. */
  onChanged?: (permission: string | null) => void
  intervalMs?: number
}

/**
 * Watches whether the folder on screen is still reachable, and reports the
 * moment it is not.
 *
 * Sharing is revocable, so a listing is only true at the instant it was
 * fetched. Someone can sit on a shared folder for an hour after the owner took
 * it back, and — with SSR-rendered data and no polling — never be told.
 *
 * Two deliberate biases, both towards silence:
 *
 *  - Only an explicit `ok: false` counts as a loss. Timeouts, offline tabs and
 *    5xx are not evidence, and a false "you were removed" is far worse than a
 *    late true one.
 *  - A hidden tab is not polled at all. It probes once on becoming visible
 *    again, which is the only moment the answer can matter to anyone.
 */
export function useAccessWatch(options: Options) {
  const lost = ref(false)
  if (import.meta.server) return { lost }

  const every = options.intervalMs ?? ACCESS_POLL_MS
  let timer: ReturnType<typeof setInterval> | null = null
  let inFlight = false

  async function probe() {
    // One at a time: a slow answer must not queue another behind it.
    if (inFlight || lost.value) return
    const url = options.endpoint()
    if (!url) return

    inFlight = true
    try {
      // `retry: false`: ofetch retries 5xx by default, which doubles the load
      // on a server that is already struggling. The next poll is 10s away.
      const res = await withTimeout(
        $fetch<AccessProbe>(url, { retry: false }),
        PROBE_TIMEOUT_MS,
        'access check',
      )
      if (!res.ok) {
        lost.value = true
        stop()
        return
      }
      const known = options.permission?.() ?? null
      if (res.permission && known && res.permission !== known) {
        options.onChanged?.(res.permission)
      }
    } catch {
      // Offline, timed out, or the server is unwell. None of those mean the
      // share was revoked, so the tab carries on as it was.
    } finally {
      inFlight = false
    }
  }

  function start() {
    if (timer) return
    timer = setInterval(probe, every)
  }

  function stop() {
    if (!timer) return
    clearInterval(timer)
    timer = null
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') {
      // The most likely moment for the answer to have changed while nobody was
      // watching, so check straight away rather than waiting out the interval.
      probe()
      start()
    } else {
      stop()
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    if (document.visibilityState === 'visible') start()
  })

  onScopeDispose(() => {
    stop()
    document.removeEventListener('visibilitychange', onVisibility)
  })

  return { lost, probe }
}
