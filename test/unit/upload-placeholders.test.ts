import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import PendingCard from '~/components/browser/PendingCard.vue'
import PendingRow from '~/components/browser/PendingRow.vue'
import type { UploadItem } from '~/composables/useUploader'

const item = (over: Partial<UploadItem> = {}): UploadItem =>
  ({
    id: 'u1',
    file: new File(['x'], 'holiday.jpg', { type: 'image/jpeg' }),
    folderId: 'f1',
    state: 'uploading',
    progress: 42,
    error: null,
    fileId: null,
    row: null,
    ...over,
  }) as UploadItem

describe('upload placeholders', () => {
  it('names the file that is arriving', () => {
    const html = mount(PendingCard, { props: { item: item() } }).html()
    expect(html).toContain('holiday.jpg')
  })

  it('is dimmed and inert, since there is nothing to open yet', () => {
    const card = mount(PendingCard, { props: { item: item() } })
    expect(card.html()).toContain('is-pending')
    expect(card.attributes('aria-busy')).toBe('true')
    // No click handlers: selecting or opening a half-uploaded file is nonsense.
    expect(card.html()).not.toContain('browser-kebab')
  })

  it('reports what stage it is at, not just that it is busy', () => {
    expect(mount(PendingCard, { props: { item: item({ state: 'queued' }) } }).text()).toContain(
      'Waiting',
    )
    expect(mount(PendingCard, { props: { item: item({ state: 'finalising' }) } }).text()).toContain(
      'Finishing',
    )
    expect(
      mount(PendingCard, { props: { item: item({ state: 'error', error: 'Too big' }) } }).text(),
    ).toContain('Too big')
  })

  it('keeps the list row on the same grid as a real one', () => {
    // Otherwise the columns jump while a file is on its way in.
    const html = mount(PendingRow, { props: { item: item() } }).html()
    expect(html).toContain('browser-row')
    expect(html).toContain('holiday.jpg')
  })
})

/**
 * A finished upload used to trigger a full refetch of the folder, so dropping
 * fifty files refetched fifty times and the grid re-sorted under the cursor on
 * every one. The server hands back the row it wrote; the page splices it in.
 */
describe('finished uploads are spliced, not refetched', () => {
  const pages = ['app/pages/drive/[[id]].vue', 'app/pages/s/[token]/[[id]].vue'].map((rel) => ({
    rel,
    src: readFileSync(resolve(__dirname, '../..', rel), 'utf8'),
  }))

  it('never refreshes the listing per completed upload', () => {
    for (const { rel, src } of pages) {
      const watcher = src.slice(src.indexOf("u.state === 'done').length"))
      // Comments here quote the wrong pattern in order to explain it, so scan
      // the code rather than the prose.
      const body = watcher
        .slice(0, watcher.indexOf('\n)'))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
      expect(body, `${rel} still refetches on every upload`).not.toMatch(/refresh\(\)/)
      /*
       * A new payload object, not a property assignment: useAsyncData's data is
       * a shallowRef in Nuxt 4, so `listing.files = [...]` changes it without
       * telling anyone — the placeholder vanished and the file appeared only
       * after a reload.
       */
      expect(body, `${rel} does not splice the row in`).toMatch(/data\.value = \{ \.\.\.listing/)
      expect(body, `${rel} mutates the shallowRef payload in place`).not.toMatch(
        /listing\.files = /,
      )
    }
  })

  it('only splices rows that belong to the folder on screen', () => {
    // A folder upload spreads files across a tree; the others are already
    // correct wherever they went.
    for (const { rel, src } of pages) {
      expect(src, rel).toMatch(/u\.folderId === listing\.folder\.id/)
    }
  })

  it('shows placeholders in both views, and past the empty state', () => {
    const drive = pages[0]!.src
    expect(drive).toContain('<BrowserPendingCard')
    expect(drive).toContain('<BrowserPendingRow')
    // A folder with files arriving is not an empty folder.
    expect(drive).toMatch(/!pendingUploads\.value\.length/)
  })

  it('lets a share link accept a drop, not just the button', () => {
    const share = pages[1]!.src
    expect(share).toMatch(/@drop\.prevent="onDrop"/)
    expect(share).toMatch(/@dragenter\.prevent="onDragEnter"/)
    expect(share).toContain('<BrowserPendingCard')
  })
})
