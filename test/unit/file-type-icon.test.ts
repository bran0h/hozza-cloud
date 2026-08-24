import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FileTypeIcon from '~/components/browser/FileTypeIcon.vue'

/**
 * The bundled icons are drawn with `fill="currentColor"`, which does nothing
 * through an <img>: the SVG is its own document, so it resolves to that
 * document's black. In dark mode every file and folder icon was a dark shape on
 * a dark background.
 *
 * Painting them as a mask makes them follow the surrounding text colour from
 * the same file. An uploaded icon must NOT be masked — an admin who uploads a
 * colourful SVG means it, and a mask flattens it to one colour.
 */
describe('FileTypeIcon', () => {
  it('masks a bundled icon, so it takes the text colour', () => {
    const wrapper = mount(FileTypeIcon, { props: { src: '/icons/filetypes/folder.svg' } })
    // The mask lives in the stylesheet; the file travels as --icon. Read the
    // property rather than the serialised HTML, which escapes the quotes.
    const el = wrapper.element as HTMLElement
    expect(el.style.getPropertyValue('--icon')).toBe('url("/icons/filetypes/folder.svg")')
    expect(wrapper.html()).not.toContain('<img')
  })

  it('leaves an uploaded icon as an image, colours intact', () => {
    const html = mount(FileTypeIcon, {
      props: { src: '/api/icons/asset/1234abcd-0000-0000-0000-000000000000' },
    }).html()
    expect(html).toContain('<img')
    expect(html).not.toContain('--icon')
  })

  it('is decorative unless given a label', () => {
    const bare = mount(FileTypeIcon, { props: { src: '/icons/filetypes/pdf.svg' } }).html()
    expect(bare).toContain('aria-hidden="true"')

    const labelled = mount(FileTypeIcon, {
      props: { src: '/icons/filetypes/pdf.svg', alt: 'PDF' },
    }).html()
    expect(labelled).toContain('aria-label="PDF"')
    expect(labelled).not.toContain('aria-hidden')
  })
})

describe('no icon is left as a bare img', () => {
  it('routes every bundled icon through the component', async () => {
    const { globSync, readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const APP = resolve(__dirname, '../../app')

    const offenders: string[] = []
    for (const rel of globSync('**/*.vue', { cwd: APP })) {
      const src = readFileSync(resolve(APP, rel), 'utf8')
      // An <img> whose src is one of our own icons is the bug, wherever it is.
      for (const m of src.matchAll(/<img[^>]*>/gs)) {
        if (/icons\/filetypes\//.test(m[0]!)) offenders.push(`app/${rel}`)
      }
      // Or one built from the icon map, which resolves to the same set.
      if (/<img[^>]*resolveIcon[^>]*>/s.test(src)) offenders.push(`app/${rel} (resolveIcon)`)
    }
    expect([...new Set(offenders)], 'use <BrowserFileTypeIcon> so dark mode works').toEqual([])
  })
})
