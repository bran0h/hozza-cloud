<script setup lang="ts">
const props = defineProps<{
  /** A path from the icon map: our own bundled set, or an uploaded asset. */
  src: string
  /** Decorative by default — the file's name is always alongside it. */
  alt?: string
}>()

/*
 * Our own icons are single-colour shapes drawn with `fill="currentColor"`, which
 * does not work through an <img>: the SVG is its own document, so currentColor
 * resolves to that document's default black rather than to the page's text
 * colour. They were dark shapes on a dark background in dark mode.
 *
 * Painting them as a mask instead makes them take the surrounding text colour
 * in either theme, from the same single file. The per-shape `opacity` in the
 * artwork survives as mask alpha, so the tonal structure is kept.
 *
 * Uploaded icons stay as an <img>: an admin who uploads a colourful SVG means
 * it, and a mask would flatten it to one colour.
 */
const isBuiltIn = computed(() => props.src.startsWith('/icons/filetypes/'))
/*
 * The URL travels as a custom property so the prefixed mask pair stays in the
 * stylesheet rather than being duplicated inline.
 */
const maskStyle = computed(() => ({ '--icon': `url("${props.src}")` }))
</script>

<template>
  <span
    v-if="isBuiltIn"
    class="icon-mask"
    :style="maskStyle"
    :role="alt ? 'img' : undefined"
    :aria-label="alt || undefined"
    :aria-hidden="alt ? undefined : 'true'"
  />
  <img v-else :src="src" :alt="alt ?? ''" :aria-hidden="alt ? undefined : 'true'" />
</template>

<style scoped>
.icon-mask {
  display: block;
  /* Square by default, so a percentage width still gives a sensible height. */
  aspect-ratio: 1;
  background-color: currentColor;
  mask-image: var(--icon);
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
  -webkit-mask-image: var(--icon);
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
}
</style>
