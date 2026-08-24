import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import AdminNav from '~/components/admin/Nav.vue'

/**
 * The admin sections are only reachable through this nav, so an unlabelled tab
 * is an inaccessible section.
 *
 * That is exactly what shipped: `<NTabPane v-for :tab="t.label" />` renders four
 * tabs with empty labels, because NTabs builds its nav from each pane's vnode
 * props and that prop does not survive a v-for. Nothing failed — the page just
 * had four blank tabs on it, and "File icons" looked like it was never built.
 */
describe('admin nav', () => {
  const SECTIONS = ['Users', 'Settings', 'File icons', 'Audit log']

  it('labels every tab', () => {
    const text = mount(AdminNav).text()
    for (const section of SECTIONS) {
      expect(text, `"${section}" has no visible tab`).toContain(section)
    }
  })

  it('points each tab at its own route', () => {
    const html = mount(AdminNav).html()
    for (const path of ['/admin', '/admin/settings', '/admin/icons', '/admin/audit']) {
      expect(html).toContain(`data-name="${path}"`)
    }
  })
})
