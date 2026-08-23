import { describe, expect, it, vi } from 'vitest'
import { withTimeout } from '~/utils/withTimeout'

/**
 * supabase-js has no request timeout. During a Supabase auth outage
 * `/auth/v1/token` stopped answering entirely rather than erroring, so a
 * sign-in click spun forever with nothing on screen to explain it.
 */
describe('withTimeout', () => {
  it('passes a value straight through', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 50, 'x')).resolves.toBe('ok')
  })

  it('passes a rejection straight through', async () => {
    await expect(withTimeout(Promise.reject(new Error('nope')), 50, 'x')).rejects.toThrow('nope')
  })

  it('rejects when nothing ever settles', async () => {
    vi.useFakeTimers()
    const pending = withTimeout(new Promise(() => {}), 1000, 'Sign-in')
    const assertion = expect(pending).rejects.toThrow('Sign-in timed out after 1s')
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
    vi.useRealTimers()
  })

  it('does not fire the timer once resolved', async () => {
    vi.useFakeTimers()
    const spy = vi.spyOn(globalThis, 'clearTimeout')
    await withTimeout(Promise.resolve(1), 1000, 'x')
    expect(spy).toHaveBeenCalled()
    vi.useRealTimers()
  })
})
