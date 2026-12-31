import { framelessWindow, type DesktopWindow } from '~/utils/desktop'

/** Set after mounting: the server cannot know, and hydration has to match it. */
export function useFramelessWindow() {
  const kind = ref<DesktopWindow | null>(null)
  onMounted(() => {
    kind.value = framelessWindow()
  })
  return kind
}
