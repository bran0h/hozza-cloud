import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import FileCard from '~/components/browser/FileCard.vue'
import FolderCard from '~/components/browser/FolderCard.vue'

const folder = { id: 'f1', name: 'Photos', size_bytes: 2048, file_count: 3 }

const file = {
  id: 'x1',
  name: 'shot.png',
  extension: 'png',
  mime_type: 'image/png',
  size_bytes: 1024,
  status: 'ready',
  preview_status: 'none',
  duration_seconds: null,
}

describe('browser cards', () => {
  /**
   * Regression: the card handler ran, the event then bubbled to the page-level
   * handler which was called with no id, cleared the selection and swapped the
   * item menu for the background one. Right-clicking a folder showed
   * "Upload files / New folder".
   */
  it('does not let a right-click bubble past the card', async () => {
    const onParentContextmenu = vi.fn()

    const wrapper = mount({
      components: { FolderCard },
      setup: () => ({ folder, onParentContextmenu }),
      template: `<div @contextmenu="onParentContextmenu">
        <FolderCard :folder="folder" />
      </div>`,
    })

    await wrapper.find('[data-browser-item]').trigger('contextmenu')

    expect(wrapper.findComponent(FolderCard).emitted('contextmenu')).toHaveLength(1)
    expect(onParentContextmenu).not.toHaveBeenCalled()
  })

  it('does not let a file card right-click bubble either', async () => {
    const onParentContextmenu = vi.fn()

    const wrapper = mount({
      components: { FileCard },
      setup: () => ({ file, onParentContextmenu }),
      template: `<div @contextmenu="onParentContextmenu">
        <FileCard :file="file" />
      </div>`,
    })

    await wrapper.find('[data-browser-item]').trigger('contextmenu')

    expect(wrapper.findComponent(FileCard).emitted('contextmenu')).toHaveLength(1)
    expect(onParentContextmenu).not.toHaveBeenCalled()
  })

  it('marks every selectable item so the page guard can recognise it', () => {
    for (const [component, props] of [
      [FolderCard, { folder }],
      [FileCard, { file }],
    ] as const) {
      const w = mount(component as any, { props: props as any })
      expect(w.find('[data-browser-item]').exists()).toBe(true)
    }
  })

  it('summarises a folder recursively rather than showing a raw byte count', () => {
    const w = mount(FolderCard, { props: { folder } })
    expect(w.text()).toContain('3 files')
    expect(w.text()).toContain('2.0 KB')
  })

  it('says Empty rather than 0 B for a folder with nothing in it', () => {
    const w = mount(FolderCard, {
      props: { folder: { id: 'e', name: 'Empty', size_bytes: 0, file_count: 0 } },
    })
    expect(w.text()).toContain('Empty')
  })
})

/**
 * A clamped name tells you there is more without telling you what it is.
 *
 * NEllipsis carries a tooltip of its own, but it appears only when it decides
 * the text overflows, and only over the text — not over the card someone is
 * actually pointing at.
 */
describe('the full name on hover', () => {
  it('is on the folder card itself', () => {
    const long = { ...folder, name: 'A folder with a very long name indeed.txt' }
    expect(mount(FolderCard, { props: { folder: long } }).attributes('title')).toBe(long.name)
  })

  it('and on the file card', () => {
    expect(mount(FileCard, { props: { file } }).attributes('title')).toBe(file.name)
  })
})
