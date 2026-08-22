import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import UploadQueue from '~/components/browser/UploadQueue.vue'
import { useUploader } from '~/composables/useUploader'

type State = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled'

function seed(states: State[]) {
  const { items } = useUploader()
  items.value = states.map((state, i) => ({
    id: `i${i}`,
    file: new File(['x'], `f${i}.txt`),
    folderId: 'f',
    state,
    progress: state === 'done' ? 100 : 0,
    error: state === 'error' ? 'boom' : null,
    fileId: null,
  })) as never
  return items
}

describe('UploadQueue', () => {
  it('shows nothing when the queue is empty', () => {
    seed([])
    expect(mount(UploadQueue).text()).toBe('')
  })

  it('caps how many rows it renders', () => {
    // A folder upload is hundreds of files; rendering them all covers the drive.
    seed(Array.from({ length: 30 }, () => 'queued' as State))
    const w = mount(UploadQueue)
    expect(w.findAll('li')).toHaveLength(4)
  })

  it('summarises the ones it did not show', () => {
    seed(Array.from({ length: 30 }, () => 'queued' as State))
    expect(mount(UploadQueue).text()).toContain('26 more')
  })

  it('shows in-flight uploads before finished ones', () => {
    seed(['done', 'done', 'done', 'done', 'uploading'])
    const rows = mount(UploadQueue).findAll('li')
    // f4 is the only active upload, so it must be on screen.
    expect(rows.some((r) => r.text().includes('f4.txt'))).toBe(true)
  })

  it('reports failures in the summary rather than burying them', () => {
    seed([...Array.from({ length: 8 }, () => 'queued' as State), 'error'])
    expect(mount(UploadQueue).text()).toContain('1 failed')
  })

  it('counts only unfinished uploads in the header', () => {
    seed(['done', 'uploading', 'queued', 'error', 'cancelled'])
    expect(mount(UploadQueue).text()).toContain('Uploading 2 files')
  })
})
