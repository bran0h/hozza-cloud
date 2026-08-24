import { mount } from '@vue/test-utils'
import { h, ref } from 'vue'
import { NMessageProvider } from 'naive-ui'
import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ShareModal from '~/components/share/ShareModal.vue'

/**
 * A folder that is already shared should not be offered "share" again — the
 * decision has been made, and what is left is managing it: change the settings,
 * stop sharing, add or remove people.
 */

interface Share {
  id: string
  audience: 'public' | 'email'
  email: string | null
  token: string | null
  permission: 'read' | 'upload'
  expires_at: string | null
  hasPassword: boolean
}

const link: Share = {
  id: 's-link',
  audience: 'public',
  email: null,
  token: 'tok',
  permission: 'read',
  expires_at: null,
  hasPassword: false,
}

const person: Share = {
  id: 's-mail',
  audience: 'email',
  email: 'someone@example.com',
  token: null,
  permission: 'read',
  expires_at: null,
  hasPassword: false,
}

/**
 * Mounts the dialog open, with the shares endpoint answering `shares`, and
 * returns the text a user would see. The modal teleports to body, so the
 * wrapper's own HTML is empty — read the document instead.
 *
 * The two field components are stubbed: this is about which controls the dialog
 * decides to show, not what they render inside.
 */
let answer: Share[] = []
registerEndpoint('/api/folders/f1/shares', () => answer)

async function openWith(shares: Share[], { mountOpen = false } = {}) {
  answer = shares
  document.body.innerHTML = ''
  // Opening is what loads the shares: the dialog stays mounted in the page and
  // fetches on the show transition, so mounting it already-open loads nothing.
  const show = ref(mountOpen)
  const wrapper = mount(NMessageProvider, {
    slots: {
      default: () =>
        h(ShareModal, {
          folderId: 'f1',
          folderName: 'Photos',
          show: show.value,
          'onUpdate:show': (v: boolean) => (show.value = v),
        }),
    },
    attachTo: document.body,
    global: {
      stubs: {
        ShareOptionsFields: { template: '<div />' },
        ShareEmailInvites: { template: '<div />' },
      },
    },
  })
  if (!mountOpen) show.value = true
  await wrapper.vm.$nextTick()
  // load() resolves off a watcher, and the tab panes render a tick later.
  await new Promise((r) => setTimeout(r, 0))
  await wrapper.vm.$nextTick()
  await new Promise((r) => setTimeout(r, 0))
  return document.body.textContent ?? ''
}

describe('share modal', () => {
  it('offers both ways to share when the folder is not shared yet', async () => {
    const text = await openWith([])
    expect(text).toContain('Share link')
    expect(text).toContain('Share by email')
  })

  it('drops the picker and manages the link when shared by link', async () => {
    const text = await openWith([link])
    expect(text).toContain('Shared with a link')
    expect(text).toContain('Stop sharing')
    expect(text).not.toContain('Share by email')
    // A link-shared folder is managed as a link, full stop — no side door back
    // into inviting people. Both panels are one-way, symmetrically.
    expect(text).not.toContain('Invite')
    // Not merely hidden: naive-ui injects its styles after the stylesheet, so a
    // `hidden` utility loses to its own rule and one lonely tab survives.
    expect(document.querySelector('.n-tabs-nav')).toBeNull()
  })

  it('drops the picker and manages people when shared by email', async () => {
    const text = await openWith([person])
    expect(text).toContain('Shared with 1 person')
    expect(text).toContain(person.email)
    // Invites need a way out too, not just Remove on each row.
    expect(text).toContain('Stop sharing')
    /*
     * And no way across to a public link. Offering "open this to anyone"
     * alongside the list of named people invites exactly the mistake this
     * dialog exists to prevent — sharing the other way means revoking first.
     */
    expect(text).not.toContain('Create link')
    expect(text).not.toContain('anyone can open')
    expect(document.querySelector('.n-tabs-nav')).toBeNull()
  })

  it('loads on the very first open, when it is mounted already showing', async () => {
    /*
     * How the drive page opens it: `v-if` on the target and `show` flip in the
     * same tick, so the component's first render already has show=true. A
     * watcher without `immediate` sees no transition, loads nothing, and offers
     * to share a folder that is already shared.
     */
    const text = await openWith([link], { mountOpen: true })
    expect(text).toContain('Shared with a link')
    expect(document.querySelector('.n-tabs-nav')).toBeNull()
  })

  it('keeps the picker when both kinds are live, since the choice is real', async () => {
    const text = await openWith([link, person])
    expect(text).toContain('Share link')
    expect(text).toContain('Share by email')
    expect(document.querySelector('.n-tabs-nav')).not.toBeNull()
  })
})

describe('drive menu', () => {
  const src = readFileSync(resolve(__dirname, '../../app/pages/drive/[[id]].vue'), 'utf8')

  it('says "manage" rather than "share" once a folder is shared', () => {
    expect(src).toContain('Manage sharing…')
    // Both entry points — the selected folder and the folder you are inside.
    expect(src).toMatch(/selectedIsShared\.value \? 'Manage sharing…'/)
    expect(src).toMatch(/currentFolderShared\.value \? 'Manage sharing…'/)
  })

  it('re-reads the listing when the dialog closes, so the badge is not stale', () => {
    expect(src).toMatch(/watch\(showShare[\s\S]{0,160}refresh\(\)/)
  })

  it('derives share state from what the listing reports', () => {
    expect(src).toMatch(/share_links > 0 \|\| f\.share_people > 0/)
    expect(src).toMatch(/shareCount/)
  })
})
