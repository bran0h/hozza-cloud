import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SearchOverlay from '~/components/search/SearchOverlay.vue'

/**
 * Search is an overlay reached by a shortcut, so the keyboard *is* the
 * interface: if ⌘K does not open it or Escape does not close it, the feature is
 * unreachable for the people most likely to use it.
 */
let answer = {
  folders: [{ id: 'fol1', name: 'Photos', in: 'My Drive' }],
  files: [
    {
      id: 'fil1',
      name: 'shot.png',
      mime_type: 'image/png',
      extension: 'png',
      size_bytes: 2048,
      in: 'Photos',
    },
  ],
  truncated: false,
}

registerEndpoint('/api/search', () => answer)

/*
 * One instance at a time, torn down between cases.
 *
 * Each overlay registers its own window listener, so two live instances both
 * handle the same ⌘K: the first opens, the second sees it already open and
 * closes it again. The app mounts exactly one, in the layout.
 */
let live: ReturnType<typeof mount> | null = null

async function mountOverlay() {
  document.body.innerHTML = ''
  live = mount({ render: () => h(SearchOverlay) }, { attachTo: document.body })
  await live.vm.$nextTick()
  return live
}

afterEach(() => {
  live?.unmount()
  live = null
  // The open flag is shared app state, so it outlives a single mount.
  useSearchOverlay().open.value = false
})

const press = (key: string, opts: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, ...opts }))

const body = () => document.body.innerHTML

describe('search overlay', () => {
  it('stays closed until asked for', async () => {
    await mountOverlay()
    expect(body()).not.toContain('aria-label="Search"')
  })

  it('opens on ⌘K and on Ctrl+K, so both platforms can reach it', async () => {
    const wrapper = await mountOverlay()

    press('k', { metaKey: true })
    await wrapper.vm.$nextTick()
    expect(body()).toContain('aria-label="Search"')

    press('Escape')
    await wrapper.vm.$nextTick()
    expect(body()).not.toContain('aria-label="Search"')

    press('k', { ctrlKey: true })
    await wrapper.vm.$nextTick()
    expect(body()).toContain('aria-label="Search"')
  })

  it('closes again on a second ⌘K', async () => {
    const wrapper = await mountOverlay()
    press('k', { metaKey: true })
    await wrapper.vm.$nextTick()
    press('k', { metaKey: true })
    await wrapper.vm.$nextTick()
    expect(body()).not.toContain('aria-label="Search"')
  })

  it('lists folders and files once a query returns', async () => {
    const wrapper = await mountOverlay()
    press('k', { metaKey: true })
    await wrapper.vm.$nextTick()

    // Typing is debounced, so drive the search directly rather than waiting.
    const input = document.querySelector('input')!
    input.value = 'sho'
    input.dispatchEvent(new Event('input'))

    await vi.waitFor(() => {
      expect(body()).toContain('shot.png')
    })
    expect(body()).toContain('Photos')
    expect(body()).toContain('in Photos')
  })

  it('moves the highlight with the arrow keys', async () => {
    answer = {
      folders: [{ id: 'fol1', name: 'Photos', in: 'My Drive' }],
      files: [
        {
          id: 'fil1',
          name: 'a.png',
          mime_type: 'image/png',
          extension: 'png',
          size_bytes: 1,
          in: 'Photos',
        },
        {
          id: 'fil2',
          name: 'b.png',
          mime_type: 'image/png',
          extension: 'png',
          size_bytes: 2,
          in: 'Photos',
        },
      ],
      truncated: false,
    }

    const wrapper = await mountOverlay()
    press('k', { metaKey: true })
    await wrapper.vm.$nextTick()

    const input = document.querySelector('input')!
    input.value = 'p'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[role="option"]').length).toBe(3)
    })

    const selected = () =>
      [...document.querySelectorAll('[role="option"]')].findIndex(
        (el) => el.getAttribute('aria-selected') === 'true',
      )
    expect(selected()).toBe(0)

    /*
     * Dispatched from the input, which is where focus actually is — a window
     * listener only sees these because they bubble, and an input that swallowed
     * them would leave the arrows dead.
     */
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(selected()).toBe(1)

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(selected()).toBe(1)

    // And it stops at the ends rather than wrapping or going out of range.
    for (let i = 0; i < 5; i++)
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(selected()).toBe(2)
  })

  it('says so when nothing matches, rather than looking broken', async () => {
    answer = { folders: [], files: [], truncated: false }
    const wrapper = await mountOverlay()
    press('k', { metaKey: true })
    await wrapper.vm.$nextTick()

    const input = document.querySelector('input')!
    input.value = 'zzzz'
    input.dispatchEvent(new Event('input'))

    await vi.waitFor(() => {
      expect(body()).toContain('Nothing matches')
    })
  })
})
