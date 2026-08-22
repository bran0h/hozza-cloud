import { setup } from '@css-render/vue3-ssr'

/**
 * naive-ui renders its CSS at runtime via css-render. On the server there is no
 * `document` to inject into, so without this plugin the SSR response ships
 * unstyled markup and the page restyles itself on hydration.
 *
 * `collect()` hands back complete `<style cssr-id="...">` tags rather than raw
 * CSS. The id has to survive into the HTML: on hydration css-render skips any
 * style it can already find via `style[cssr-id="..."]`, so flattening these into
 * one blob would make the client re-inject every rule. Hence the reparse.
 *
 * `app:rendered` is the earliest hook where the styles exist (they are produced
 * by the component render) and it still runs before `renderSSRHead`.
 */
const STYLE_RE = /<style cssr-id="([^"]+)">([\s\S]*?)<\/style>/g

export default defineNuxtPlugin((nuxtApp) => {
  const { collect } = setup(nuxtApp.vueApp)

  nuxtApp.hook('app:rendered', (ctx) => {
    const raw = collect()
    if (!raw) return

    const style = [...raw.matchAll(STYLE_RE)].map(([, id, css]) => ({
      'cssr-id': id,
      'innerHTML': css!.trim(),
    }))

    if (style.length) ctx.ssrContext!.head.push({ style })
  })
})
