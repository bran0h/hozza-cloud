import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

/**
 * Comments in this codebase quote the very patterns some of these tests forbid,
 * in order to explain them — so anything checking for an absence reads the code
 * with the prose taken out.
 */
const codeOf = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const migration = read('database/migrations/20260824_103804_add_file_shares.ts')
const resolveShare = read('server/utils/resolveShare.ts')
const create = read('server/api/files/[id]/shares.post.ts')
const landing = read('server/api/share/[token]/index.get.ts')

/**
 * "Send me that one PDF" used to mean making a folder for it. A share now
 * targets a folder *or* a file — one table, one token space, one password
 * implementation.
 */
describe('the data model', () => {
  it('keeps one row shape with exactly one target', () => {
    // Neither would be a share of nothing; both would make every read path
    // ambiguous about what it is scoped to.
    expect(migration).toMatch(/folder_shares_one_target check/)
    expect(migration).toMatch(/folder_id is not null and file_id is null/)
    expect(migration).toMatch(/folder_id is null and file_id is not null/)
  })

  it('never lets a file share grant folder access', () => {
    /*
     * folder_permission() matches on `s.folder_id = any(chain)`, so a row with
     * a null folder_id can never satisfy it. The isolation is structural rather
     * than a rule someone has to remember — this asserts the premise still
     * holds.
     */
    const helpers = read('database/migrations/20260822_121100_create_rls_helpers.ts')
    expect(helpers).toMatch(/s\.folder_id = any \(t\.chain\)/)
  })

  it('lets the file owner manage their own file shares', () => {
    /*
     * The policies read `folder_permission(folder_id) = 'owner'`, which is null
     * — and so false — for a file share. Left alone, an owner could not see or
     * revoke a link they had just created.
     */
    expect(migration).toMatch(/can_manage_share/)
    expect(migration).toMatch(/from public\.files f/)
  })
})

describe('creating a file link', () => {
  it('is public-link only', () => {
    /*
     * An email share would need new RLS paths on `files` for a share that names
     * no folder. A link needs none, being resolved server-side.
     */
    expect(create).toMatch(/z\.literal\('public'\)/)
    expect(create).not.toMatch(/audience: 'email'/)
  })

  it('is read-only, since "upload" means nothing for one file', () => {
    expect(create).toMatch(/permission: 'read'/)
  })

  it('stores no folder alongside the file', () => {
    // Otherwise the link would say where the file lives, and folder_permission
    // might grant access to it.
    expect(create).toMatch(/folder_id: null/)
  })

  it('refuses a file that has not finished uploading', () => {
    // The link would open onto nothing.
    expect(create).toMatch(/status !== 'ready'/)
  })

  it('is decided by the folder owner', () => {
    expect(create).toMatch(/folderPermission\(event, file\.folder_id\)\) !== 'owner'/)
  })
})

describe('opening a file link', () => {
  it('says which kind of share it is', () => {
    // The page cannot know before it asks, so the answer carries the shape.
    expect(landing).toMatch(/kind: 'file' as const/)
    expect(landing).toMatch(/kind: 'folder' as const/)
  })

  it('authorises exactly that one file, not its siblings', () => {
    const guard = resolveShare.slice(resolveShare.indexOf("if (share.kind === 'file')"))
    expect(guard).toMatch(/share\.fileId !== fileId/)
  })

  it('refuses the folder-shaped routes outright', () => {
    // Listing, uploading and subfolder creation have no meaning for a file
    // share, and would read a null folderId.
    expect(resolveShare).toMatch(/export function requireFolderShare/)
    expect(read('server/utils/shareListing.ts')).toMatch(/requireFolderShare\(share\)/)
    // assertFolderInShare is the gate every folder route funnels through.
    const assert = resolveShare.slice(
      resolveShare.indexOf('export async function assertFolderInShare'),
    )
    expect(assert.slice(0, 400)).toMatch(/requireFolderShare\(share\)/)
  })

  it('tells the visitor nothing about where the file lives', () => {
    /*
     * No folder, no breadcrumbs, no owner. That is the whole difference between
     * sharing a file and sharing the folder it happens to sit in.
     */
    const code = codeOf(landing)
    const fileBranch = code.slice(
      code.indexOf("if (share.kind === 'file')"),
      code.indexOf('requireFolderShare'),
    )
    expect(fileBranch).not.toMatch(/breadcrumb/i)
    expect(fileBranch).not.toMatch(/owner/i)
    expect(fileBranch).not.toMatch(/folder:/)
  })

  it('dies with the file, like a folder link dies with its folder', () => {
    const check = resolveShare.slice(resolveShare.indexOf('if (share.file_id) {'))
    expect(check).toMatch(/\.eq\('status', 'ready'\)/)
    expect(check).toMatch(/\.is\('deleted_at', null\)/)
  })
})

describe('the dialog', () => {
  const fileModal = read('app/components/share/FileModal.vue')
  const folderModal = read('app/components/share/ShareModal.vue')
  const drive = read('app/pages/drive/[[id]].vue')

  it('is its own component, not a mode of the folder one', () => {
    /*
     * Half of a folder share means nothing for one file — who may upload to it,
     * inviting a named person — and a shared component showing those anyway
     * reads as broken.
     */
    expect(fileModal).toMatch(/defineProps<\{ fileId: string; fileName: string \}>/)
    expect(drive).toMatch(/<ShareFileModal/)
  })

  it('offers no upload permission, which a file cannot have', () => {
    const code = codeOf(fileModal)
    expect(code).not.toMatch(/permission/)
    expect(code).not.toMatch(/ShareOptionsFields/)
  })

  it('offers no invitations, which the model has no folder for', () => {
    const code = codeOf(fileModal)
    expect(code).not.toMatch(/email/i)
    expect(code).not.toMatch(/NTabs/)
  })

  it('keeps expiry and password, which do mean something', () => {
    expect(fileModal).toMatch(/usePassword/)
    expect(fileModal).toMatch(/useExpiry/)
  })

  it('leaves the folder dialog folder-only', () => {
    expect(folderModal).toMatch(/defineProps<\{ folderId: string; folderName: string \}>/)
    expect(folderModal).not.toMatch(/fileId/)
  })
})
