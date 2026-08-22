import { describe, expect, it, vi } from 'vitest'
import { useLongPress } from '~/composables/useLongPress'

function touch(x: number, y: number) {
  return { touches: [{ clientX: x, clientY: y }] } as unknown as TouchEvent
}

describe('useLongPress', () => {
  it('fires after the hold delay', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const lp = useLongPress(fn, { delay: 500 })
    lp.onTouchstart(touch(10, 10))
    vi.advanceTimersByTime(499)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  it('passes the touch position so the menu opens under the finger', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    useLongPress(fn).onTouchstart(touch(42, 99))
    vi.advanceTimersByTime(600)
    expect(fn.mock.calls[0]![0]).toMatchObject({ clientX: 42, clientY: 99 })
    vi.useRealTimers()
  })

  it('cancels when the finger moves — that is a scroll, not a press', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const lp = useLongPress(fn, { moveTolerance: 10 })
    lp.onTouchstart(touch(10, 10))
    lp.onTouchmove(touch(10, 40))
    vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('tolerates a small wobble', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const lp = useLongPress(fn, { moveTolerance: 10 })
    lp.onTouchstart(touch(10, 10))
    lp.onTouchmove(touch(13, 14))
    vi.advanceTimersByTime(1000)
    expect(fn).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  it('cancels when the finger lifts early', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const lp = useLongPress(fn)
    lp.onTouchstart(touch(10, 10))
    lp.onTouchend()
    vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('swallows the click the browser sends after the press', () => {
    // Otherwise the item is selected or opened underneath the menu that the
    // press just opened.
    vi.useFakeTimers()
    const lp = useLongPress(vi.fn())
    lp.onTouchstart(touch(10, 10))
    vi.advanceTimersByTime(600)

    const click = { stopPropagation: vi.fn(), preventDefault: vi.fn() } as unknown as MouseEvent
    lp.onClickCapture(click)
    expect(click.stopPropagation).toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('leaves an ordinary tap alone', () => {
    const lp = useLongPress(vi.fn())
    const click = { stopPropagation: vi.fn(), preventDefault: vi.fn() } as unknown as MouseEvent
    lp.onClickCapture(click)
    expect(click.stopPropagation).not.toHaveBeenCalled()
  })

  it('ignores multi-touch, which is a pinch or a two-finger scroll', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    useLongPress(fn).onTouchstart({
      touches: [
        { clientX: 1, clientY: 1 },
        { clientX: 2, clientY: 2 },
      ],
    } as unknown as TouchEvent)
    vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})
