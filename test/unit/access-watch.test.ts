import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_POLL_MS, useAccessWatch } from '~/composables/useAccessWatch'

/**
 * The watcher exists to notice a revoked share, and its hardest requirement is
 * the opposite one: never claim access was lost when the network merely
 * hiccuped. A wrong "you have been removed" throws someone out of a folder they
 * still hold.
 */

let answer: { ok: boolean; permission: string | null } = { ok: true, permission: 'read' }
let failWith: number | null = null
let calls = 0

registerEndpoint('/api/folders/f1/access', () => {
  calls++
  if (failWith) throw createError({ statusCode: failWith })
  return answer
})

/** Mounts the composable in a real scope so onMounted/onScopeDispose run. */
function watchAccess(endpoint: () => string | null = () => '/api/folders/f1/access') {
  const state: { lost?: boolean } = {}
  const wrapper = mount(
    defineComponent({
      setup() {
        const { lost } = useAccessWatch({ endpoint })
        return () => {
          state.lost = lost.value
          return h('div')
        }
      },
    }),
  )
  return { wrapper, state }
}

async function tick(times = 1) {
  for (let i = 0; i < times; i++) {
    await vi.advanceTimersByTimeAsync(ACCESS_POLL_MS)
    await vi.advanceTimersByTimeAsync(0)
  }
}

beforeEach(() => {
  answer = { ok: true, permission: 'read' }
  failWith = null
  calls = 0
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useAccessWatch', () => {
  it('polls while the folder is still there, and says nothing', async () => {
    const { state } = watchAccess()
    await tick(3)
    expect(calls).toBe(3)
    expect(state.lost).toBe(false)
  })

  it('reports the loss once the server says access is gone', async () => {
    const { wrapper, state } = watchAccess()
    answer = { ok: false, permission: null }
    await tick()
    await wrapper.vm.$nextTick()
    expect(state.lost).toBe(true)
  })

  it('stops polling once access is lost, rather than asking forever', async () => {
    answer = { ok: false, permission: null }
    watchAccess()
    await tick(3)
    expect(calls).toBe(1)
  })

  it('treats a failing request as no evidence at all', async () => {
    // The whole point: offline, a 500, or a timeout is not a revocation, and
    // showing the modal for one would be worse than being late.
    failWith = 500
    const { wrapper, state } = watchAccess()
    await tick(2)
    await wrapper.vm.$nextTick()
    expect(state.lost).toBe(false)
    expect(calls).toBe(2)
  })

  it('does not probe when there is nothing on screen to watch', async () => {
    watchAccess(() => null)
    await tick(2)
    expect(calls).toBe(0)
  })

  it('stops when the page using it goes away', async () => {
    const { wrapper } = watchAccess()
    await tick()
    wrapper.unmount()
    await tick(2)
    expect(calls).toBe(1)
  })
})
