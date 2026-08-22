<script setup lang="ts">
/**
 * The supplied PNGs are 902x347 / 913x347 but the artwork only occupies a
 * 777x130 box inside them — the rest is flat padding, and they are fully
 * opaque rather than transparent.
 *
 * So rather than scaling the whole canvas (which would render the wordmark at
 * ~12px in a 56px header) we crop to the content box with background-position.
 * That is lossless and leaves the source files untouched. The remaining flat
 * background is handled by painting the header the same colour — see
 * layouts/default.vue.
 */
const props = withDefaults(defineProps<{ height?: number }>(), { height: 30 })

const mode = useThemeMode()

// Content box measured from the source files, plus a few px of breathing room
// so the tagline's descenders and the final 'E' are not clipped.
const BOX = {
  light: { src: '/light-title.png', w: 913, h: 347, x: 56, y: 111, cw: 793, ch: 139 },
  dark: { src: '/dark-title.png', w: 902, h: 347, x: 46, y: 110, cw: 793, ch: 140 },
}

const style = computed(() => {
  const b = BOX[mode.value === 'dark' ? 'dark' : 'light']
  const scale = props.height / b.ch
  return {
    width: `${(b.cw * scale).toFixed(1)}px`,
    height: `${(b.ch * scale).toFixed(1)}px`,
    backgroundImage: `url(${b.src})`,
    backgroundSize: `${(b.w * scale).toFixed(1)}px ${(b.h * scale).toFixed(1)}px`,
    backgroundPosition: `-${(b.x * scale).toFixed(1)}px -${(b.y * scale).toFixed(1)}px`,
  }
})
</script>

<template>
  <span
    class="brand"
    :style="style"
    role="img"
    aria-label="Hozzacloud — custom cloud infrastructure"
  />
</template>

<style scoped>
.brand {
  display: block;
  user-select: none;
  -webkit-user-select: none;
  background-repeat: no-repeat;
  flex: none;
}
</style>
