import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { registerEndpoint, mountSuspended } from '@nuxt/test-utils/runtime'
import { NMessageProvider } from 'naive-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import WindowControls from '~/components/WindowControls.vue'
import Tray from '~/pages/tray.vue'
import { useUploader } from '~/composables/useUploader'
import { batchProgress } from '~/utils/batchProgress'
import { desktopCallbackPage } from '~~/server/utils/desktopCallback'

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')

describe('the sign-in hand-off to the desktop app', () => {
  it('passes the code on through the app scheme', () => {
    const { status, html } = desktopCallbackPage('3f2b-ab_C')
    expect(status).toBe(200)
    expect(html).toContain('hozzacloud://auth-callback?code=3f2b-ab_C')
  })

  it('refuses anything that is not shaped like a code', () => {
    // It ends up inside a script tag.
    for (const bad of [undefined, '', ['a', 'b'], '"</script><script>alert(1)', 'a&next=//evil']) {
      const { status, html } = desktopCallbackPage(bad)
      expect(status).toBe(400)
      expect(html).not.toContain('<script')
    }
  })

  it('uses the scheme the app registers', () => {
    const conf = JSON.parse(read('desktop/src-tauri/tauri.conf.json'))
    expect(conf.plugins['deep-link'].desktop.schemes).toContain('hozzacloud')
  })
})

describe('batchProgress', () => {
  const item = (state: any, progress: number, size: number) => ({ state, progress, file: { size } })

  it('is null when nothing is uploading', () => {
    expect(batchProgress([])).toBeNull()
    expect(batchProgress([item('done', 100, 5), item('error', 40, 5)])).toBeNull()
  })

  it('weighs files by size and leaves cancelled ones out', () => {
    const items = [item('done', 100, 100), item('uploading', 0, 300), item('cancelled', 0, 9999)]
    expect(batchProgress(items)).toBe(25)
  })

  it('never says 100 before the end, and survives empty files', () => {
    expect(batchProgress([item('finalising', 100, 10)])).toBe(99)
    expect(batchProgress([item('queued', 0, 0)])).toBe(0)
  })
})

describe('the window controls', () => {
  const calls: Array<[string, unknown]> = []
  const labels = (w: Awaited<ReturnType<typeof mountSuspended>>) =>
    w.findAll('button').map((b) => b.attributes('aria-label'))

  beforeEach(() => {
    calls.length = 0
    vi.stubGlobal('__TAURI_INTERNALS__', {
      invoke: async (cmd: string, args: unknown) => {
        calls.push([cmd, args])
        return cmd.endsWith('is_fullscreen') ? false : undefined
      },
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('are not there in a browser', async () => {
    expect(labels(await mountSuspended(WindowControls))).toEqual([])
  })

  it('are not doubled in app 0.1, which has a native title bar', async () => {
    vi.stubGlobal('__HOZZA_DESKTOP__', true)
    expect(labels(await mountSuspended(WindowControls))).toEqual([])
  })

  it('close, minimize and fill the screen in the main window', async () => {
    vi.stubGlobal('__HOZZA_WINDOW__', 'main')
    const w = await mountSuspended(WindowControls)
    expect(labels(w)).toEqual(['Close', 'Minimize', 'Full screen'])
    for (const b of w.findAll('button')) await b.trigger('click')
    await vi.waitFor(() =>
      expect(calls).toEqual([
        ['plugin:window|close', undefined],
        ['plugin:window|minimize', undefined],
        ['plugin:window|is_fullscreen', undefined],
        ['plugin:window|set_fullscreen', { value: true }],
      ]),
    )
  })

  it('are left out of the uploader, which closes on Escape', async () => {
    vi.stubGlobal('__HOZZA_WINDOW__', 'tray')
    expect(labels(await mountSuspended(WindowControls))).toEqual([])

    const w = await mountSuspended({
      render: () => h(NMessageProvider, null, { default: () => h(Tray) }),
    })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(calls).toEqual([['plugin:window|close', undefined]])
    w.unmount()
  })

  it('call nothing that the app does not allow', () => {
    const allowed = read('desktop/src-tauri/src/main.rs')
    for (const cmd of ['close', 'minimize', 'is-fullscreen', 'set-fullscreen'])
      expect(allowed).toContain(`"${cmd}"`)
  })
})

describe('the menu bar window', () => {
  let root: string | null = 'root-id'
  registerEndpoint('/api/drive-root', () => ({ id: root }))

  const mountTray = () =>
    mountSuspended({ render: () => h(NMessageProvider, null, { default: () => h(Tray) }) })

  afterEach(() => {
    useUploader().items.value = []
  })

  it('queues dropped files into the root of the drive', async () => {
    root = 'root-id'
    const w = await mountTray()
    const file = new File(['x'], 'a.txt')
    await w.find('main').trigger('drop', { dataTransfer: { items: [], files: [file] } })
    const { items } = useUploader()
    await vi.waitFor(() => expect(items.value).toHaveLength(1))
    expect(items.value[0]).toMatchObject({ folderId: 'root-id', file })
  })

  describe('with a folder chosen', () => {
    let exists = true
    registerEndpoint('/api/folders/docs/access', () => ({ ok: exists }))
    const save = (owner: string) =>
      localStorage.setItem('tray-folder', JSON.stringify({ id: 'docs', name: 'Docs', root: owner }))
    const drop = (w: Awaited<ReturnType<typeof mountTray>>) =>
      w.find('main').trigger('drop', {
        dataTransfer: { items: [], files: [new File(['x'], 'a.txt')] },
      })

    beforeEach(() => {
      root = 'root-id'
      exists = true
    })
    afterEach(() => localStorage.removeItem('tray-folder'))

    it('remembers it and uploads there', async () => {
      save('root-id')
      const w = await mountTray()
      await vi.waitFor(() => expect(w.text()).toContain('Docs'))
      await drop(w)
      const { items } = useUploader()
      await vi.waitFor(() => expect(items.value).toHaveLength(1))
      expect(items.value[0]!.folderId).toBe('docs')
    })

    it('opens it in the main window', async () => {
      save('root-id')
      const w = await mountTray()
      await vi.waitFor(() =>
        expect(w.find('a[target=_blank]').attributes('href')).toBe('/drive/docs'),
      )
      expect(w.find('a[target=_blank]').text()).toBe('Open explorer')
    })

    it('ignores one chosen by another account', async () => {
      save('someone-else')
      const w = await mountTray()
      await vi.waitFor(() => expect(w.text()).toContain('My Drive'))
      expect(w.text()).not.toContain('Docs')
    })

    it('uploads nothing, rather than elsewhere, once it is deleted', async () => {
      save('root-id')
      exists = false
      const w = await mountTray()
      await vi.waitFor(() => expect(w.text()).toContain('Docs'))
      await drop(w)
      await vi.waitFor(() => expect(w.text()).not.toContain('Docs'))
      expect(useUploader().items.value).toHaveLength(0)
      expect(localStorage.getItem('tray-folder')).toBeNull()
    })
  })

  it('says so when the account has no drive', async () => {
    root = null
    const w = await mountTray()
    await vi.waitFor(() => expect(w.text()).toContain('no drive of its own'))
  })
})
