interface LongPressOptions {
  /** How long to hold before it counts. */
  delay?: number
  /** Movement beyond this many pixels is a scroll, not a press. */
  moveTolerance?: number
}

/**
 * Long-press as a stand-in for right-click on touch devices.
 *
 * Two things make this fiddly and both are handled here:
 *
 *  - A press that moves is a scroll. Cancelling on movement beyond a few pixels
 *    is what stops the menu firing every time someone flicks the list.
 *  - After the menu opens, the browser still delivers the touch as a click.
 *    Without swallowing that, the item gets selected or opened underneath the
 *    menu that just appeared.
 *
 * Returns handlers to bind directly, rather than a directive, so the component
 * stays explicit about what it is wiring up.
 */
export function useLongPress(
  onLongPress: (event: MouseEvent) => void,
  options: LongPressOptions = {},
) {
  const { delay = 500, moveTolerance = 10 } = options

  let timer: ReturnType<typeof setTimeout> | null = null
  let startX = 0
  let startY = 0
  let fired = false

  function cancel() {
    if (timer) clearTimeout(timer)
    timer = null
  }

  function onTouchstart(e: TouchEvent) {
    const touch = e.touches[0]
    if (!touch || e.touches.length > 1) return

    fired = false
    startX = touch.clientX
    startY = touch.clientY

    timer = setTimeout(() => {
      fired = true
      timer = null
      // A real MouseEvent so the receiving handler can read clientX/clientY
      // exactly as it does for a right-click.
      onLongPress(
        new MouseEvent('contextmenu', {
          clientX: startX,
          clientY: startY,
          bubbles: false,
        }),
      )
    }, delay)
  }

  function onTouchmove(e: TouchEvent) {
    const touch = e.touches[0]
    if (!touch) return
    if (
      Math.abs(touch.clientX - startX) > moveTolerance ||
      Math.abs(touch.clientY - startY) > moveTolerance
    ) {
      cancel()
    }
  }

  function onTouchend() {
    cancel()
  }

  /** Bind to @click.capture so the press does not also select or open. */
  function onClickCapture(e: MouseEvent) {
    if (!fired) return
    fired = false
    e.stopPropagation()
    e.preventDefault()
  }

  return {
    onTouchstart,
    onTouchmove,
    onTouchend,
    onTouchcancel: onTouchend,
    onClickCapture,
  }
}
