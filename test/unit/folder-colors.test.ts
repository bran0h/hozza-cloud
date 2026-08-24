import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import FolderCard from '~/components/browser/FolderCard.vue'
import ColorPicker from '~/components/browser/ColorPicker.vue'
import { FOLDER_COLORS, folderColorHex, isFolderColor } from '~~/shared/constants'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

/**
 * A fixed palette rather than free-form hex: a colour chosen in light mode is
 * unreadable in dark mode as often as not, and a drive where every folder is a
 * slightly different blue communicates nothing.
 */
describe('the palette', () => {
  it('accepts only its own keys', () => {
    expect(isFolderColor('blue')).toBe(true)
    expect(isFolderColor('#ff0000')).toBe(false)
    expect(isFolderColor('chartreuse')).toBe(false)
    expect(isFolderColor(null)).toBe(false)
  })

  it('resolves a key to a hex, and anything else to no accent', () => {
    expect(folderColorHex('teal')).toBe(FOLDER_COLORS.teal)
    expect(folderColorHex(null)).toBeNull()
    expect(folderColorHex('rebeccapurple')).toBeNull()
  })

  it('is enforced by the database, not only by the API', () => {
    // A write path that forgot to validate would otherwise put junk in the
    // column and every reader would have to cope.
    const migration = read('database/migrations/20260824_111657_add_folder_colors.ts')
    expect(migration).toMatch(/folders_color_palette check/)
    for (const key of Object.keys(FOLDER_COLORS)) {
      expect(migration, `${key} missing from the constraint`).toContain(`'${key}'`)
    }
  })

  it('and by the endpoints that write it', () => {
    for (const rel of [
      'server/api/folders/index.post.ts',
      'server/api/folders/[id]/index.patch.ts',
    ]) {
      expect(read(rel), rel).toMatch(
        /z\s*\n?\s*\.enum\(FOLDER_COLOR_KEYS|z\.enum\(FOLDER_COLOR_KEYS/,
      )
    }
  })
})

describe('a coloured folder', () => {
  const folder = { id: 'f1', name: 'Photos', size_bytes: 0, file_count: 0 }

  it('tints its icon', () => {
    /*
     * The icon is painted as a mask over currentColor (see FileTypeIcon), so an
     * accent is one declaration rather than a second set of artwork.
     */
    const html = mount(FolderCard, { props: { folder: { ...folder, color: 'violet' } } }).html()
    expect(html).toContain(FOLDER_COLORS.violet)
  })

  it('looks exactly as before without one', () => {
    const html = mount(FolderCard, { props: { folder } }).html()
    for (const hex of Object.values(FOLDER_COLORS)) expect(html).not.toContain(hex)
  })

  it('ignores a colour the palette does not know', () => {
    // A row written before the constraint, or by hand.
    const html = mount(FolderCard, { props: { folder: { ...folder, color: 'neon' } } }).html()
    expect(html).not.toContain('neon')
  })
})

describe('the picker', () => {
  it('offers every colour plus a way to have none', () => {
    const wrapper = mount(ColorPicker, { props: { modelValue: null } })
    const swatches = wrapper.findAll('[role="radio"]')
    expect(swatches.length).toBe(Object.keys(FOLDER_COLORS).length + 1)
    expect(wrapper.html()).toContain('aria-label="No colour"')
  })

  it('reports the choice, and clearing it', async () => {
    const wrapper = mount(ColorPicker, { props: { modelValue: null } })
    await wrapper.find('[aria-label="green"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['green'])

    await wrapper.find('[aria-label="No colour"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([null])
  })

  it('marks the current choice for assistive tech, not only visually', () => {
    const wrapper = mount(ColorPicker, { props: { modelValue: 'pink' } })
    expect(wrapper.find('[aria-label="pink"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('[aria-label="blue"]').attributes('aria-checked')).toBe('false')
  })
})
