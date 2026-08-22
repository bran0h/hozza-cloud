import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import EmailInvites from '~/components/share/EmailInvites.vue'

/**
 * Replaced NDynamicTags, which rendered as a bare unlabelled box and silently
 * accepted anything. These cover the behaviour that box did not have.
 */
function setup(initial: string[] = []) {
  const wrapper = mount(EmailInvites, { props: { modelValue: initial } })
  const input = wrapper.find('input')
  const type = async (v: string) => {
    await input.setValue(v)
    await input.trigger('keydown.enter')
  }
  const emitted = () => (wrapper.emitted('update:modelValue')?.at(-1)?.[0] ?? initial) as string[]
  return { wrapper, input, type, emitted }
}

describe('EmailInvites', () => {
  it('adds a valid address on Enter', async () => {
    const { type, emitted } = setup()
    await type('a@example.com')
    expect(emitted()).toEqual(['a@example.com'])
  })

  it('splits a pasted list on commas, semicolons and spaces', async () => {
    const { type, emitted } = setup()
    await type('a@x.com, b@y.com;c@z.com d@w.com')
    expect(emitted()).toEqual(['a@x.com', 'b@y.com', 'c@z.com', 'd@w.com'])
  })

  it('rejects something that is obviously not an address', async () => {
    const { wrapper, type } = setup()
    await type('not-an-email')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.text()).toContain('does not look like an email address')
  })

  it('rejects the whole batch if any entry is malformed', async () => {
    const { wrapper, type } = setup()
    await type('good@x.com, broken')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('ignores a duplicate regardless of case', async () => {
    const { type, emitted } = setup(['A@Example.com'])
    await type('a@example.com')
    expect(emitted()).toEqual(['A@Example.com'])
  })

  it('does NOT add on blur — clicking away must not commit a half-typed address', async () => {
    const { wrapper, input } = setup()
    await input.setValue('half-typed')
    await input.trigger('blur')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('flush() commits a typed-but-unsubmitted address at submit time', async () => {
    // The parent calls this before creating, so what was typed is not lost —
    // but it happens on submit, not because focus moved.
    const { wrapper, input, emitted } = setup()
    await input.setValue('late@example.com')
    expect((wrapper.vm as any).flush()).toBe(true)
    expect(emitted()).toEqual(['late@example.com'])
  })

  it('flush() reports false when the leftover draft is invalid', async () => {
    const { wrapper, input } = setup()
    await input.setValue('nonsense')
    expect((wrapper.vm as any).flush()).toBe(false)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('flush() is a no-op on an empty input', () => {
    const { wrapper } = setup()
    expect((wrapper.vm as any).flush()).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('renders each address as a removable tag', () => {
    const { wrapper } = setup(['a@x.com', 'b@y.com'])
    expect(wrapper.text()).toContain('a@x.com')
    expect(wrapper.text()).toContain('b@y.com')
  })

  it('does nothing on an empty submit', async () => {
    const { wrapper, type } = setup()
    await type('   ')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})
