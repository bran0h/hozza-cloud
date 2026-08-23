import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ItemRow from '~/components/browser/ItemRow.vue'

/**
 * These used to be asserted against server-rendered HTML. The listing is now
 * fetched on the client, so the markup never appears in the SSR response and
 * those checks silently became untestable there — mounting the component is
 * where they belong.
 */
const file = {
  id: 'f1',
  name: 'shot.png',
  extension: 'png',
  mime_type: 'image/png',
  size_bytes: 1024,
  status: 'ready',
  preview_status: 'none',
  owner: { full_name: 'Ada Lovelace', email: 'ada@example.com' },
  created_at: '2026-03-01T10:00:00Z',
  updated_at: '2026-03-02T11:00:00Z',
}

const folder = {
  id: 'd1',
  name: 'Photos',
  size_bytes: 2048,
  file_count: 3,
  owner: { full_name: 'Ada Lovelace', email: 'ada@example.com' },
  created_at: '2026-03-01T10:00:00Z',
  updated_at: '2026-03-02T11:00:00Z',
}

describe('ItemRow', () => {
  it('shows a human file type rather than the raw mime string', () => {
    const w = mount(ItemRow, { props: { item: file, kind: 'file' } })
    expect(w.text()).toContain('PNG image')
    expect(w.text()).not.toContain('image/png')
  })

  it('describes a folder by its contents', () => {
    const w = mount(ItemRow, { props: { item: folder, kind: 'folder' } })
    expect(w.text()).toContain('Folder · 3 files')
  })

  it('names who uploaded it', () => {
    const w = mount(ItemRow, { props: { item: file, kind: 'file' } })
    expect(w.text()).toContain('Ada Lovelace')
  })

  it('falls back to the email when there is no display name', () => {
    const w = mount(ItemRow, {
      props: { item: { ...file, owner: { full_name: null, email: 'x@y.z' } }, kind: 'file' },
    })
    expect(w.text()).toContain('x@y.z')
  })

  it('shows both timestamps', () => {
    const w = mount(ItemRow, { props: { item: file, kind: 'file' } })
    // Two separate date cells — created and modified are distinct columns.
    // Created and modified are separate cells, both tabular for alignment.
    expect(w.findAll('.cell.tabular-nums')).toHaveLength(3)
  })

  it('reports a folder size, not a dash', () => {
    const w = mount(ItemRow, { props: { item: folder, kind: 'folder' } })
    expect(w.text()).toContain('2.0 KB')
  })

  it('exposes an overflow button for touch devices', () => {
    const w = mount(ItemRow, { props: { item: file, kind: 'file' } })
    expect(w.find('[aria-label="More actions"]').exists()).toBe(true)
  })

  it('emits contextmenu from the overflow button without selecting the row', async () => {
    const w = mount(ItemRow, { props: { item: file, kind: 'file' } })
    await w.find('[aria-label="More actions"]').trigger('click')
    expect(w.emitted('contextmenu')).toHaveLength(1)
    expect(w.emitted('select')).toBeUndefined()
  })
})
