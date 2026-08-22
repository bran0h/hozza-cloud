import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every PascalCase component referenced in a template must resolve to a real
 * auto-imported component.
 *
 * `<ShareShareModal>` shipped and broke the share dialog at runtime: neither
 * ESLint nor vue-tsc checks component resolution, and the build succeeds
 * because Vue only resolves names when the template renders. Nuxt also
 * *deduplicates* a repeated directory prefix — `components/share/ShareModal.vue`
 * registers as `ShareModal`, not `ShareShareModal` — which is exactly the trap.
 */
const ROOT = resolve(__dirname, '../..')
const COMPONENTS_DIR = join(ROOT, 'app/components')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

/** Mirrors Nuxt's auto-import naming, including prefix de-duplication. */
function registeredName(file: string): string {
  const rel = relative(COMPONENTS_DIR, file).replace(/\.vue$/, '')
  const segments = rel.split('/').map((s) => s[0]!.toUpperCase() + s.slice(1))

  let name = ''
  for (const segment of segments) {
    // Nuxt drops a segment the accumulated name already ends with, so
    // share/ShareModal becomes ShareModal rather than ShareShareModal.
    if (segment.startsWith(name) && name) name = segment
    else if (name.endsWith(segment)) continue
    else name += segment
  }
  return name
}

const componentFiles = walk(COMPONENTS_DIR).filter((f) => f.endsWith('.vue'))
const registered = new Set(componentFiles.map(registeredName))

// Components Nuxt provides itself, plus naive-ui's, which are imported explicitly.
const BUILT_IN =
  /^(NuxtPage|NuxtLayout|NuxtLink|NuxtLoadingIndicator|NuxtErrorBoundary|NuxtIsland|NuxtImg|NuxtPicture|ClientOnly|DevOnly|Teleport|Transition|TransitionGroup|KeepAlive|Suspense|Component)$/

const templateFiles = [
  ...walk(join(ROOT, 'app/pages')),
  ...componentFiles,
  ...walk(join(ROOT, 'app/layouts')),
].filter((f) => f.endsWith('.vue'))

describe('component references resolve', () => {
  it('finds the component files it is meant to check', () => {
    expect(componentFiles.length).toBeGreaterThan(5)
    expect(registered.has('ShareModal')).toBe(true)
    expect(registered.has('BrowserFileCard')).toBe(true)
    // The bug this test exists for:
    expect(registered.has('ShareShareModal')).toBe(false)
  })

  it.each(templateFiles.map((f) => [relative(ROOT, f), f]))('%s', (_label, file) => {
    const src = readFileSync(file, 'utf8')
    const template = src.slice(src.indexOf('<template>'))

    const used = new Set([...template.matchAll(/<([A-Z][A-Za-z0-9]*)[\s/>]/g)].map((m) => m[1]!))

    // Anything explicitly imported in the script block is resolved, whatever
    // its source — naive-ui components, local .vue files, everything.
    const script = src.slice(0, src.indexOf('<template>'))
    const imported = new Set<string>()
    for (const m of script.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from/gs)) {
      for (const part of m[1]!.split(',')) {
        const ident = part
          .trim()
          .split(/\s+as\s+/)
          .pop()
          ?.trim()
        if (ident) imported.add(ident)
      }
    }
    for (const m of script.matchAll(/import\s+([A-Z][A-Za-z0-9]*)\s+from/g)) {
      imported.add(m[1]!)
    }

    const unresolved = [...used].filter(
      (name) => !registered.has(name) && !imported.has(name) && !BUILT_IN.test(name),
    )

    expect(unresolved, `unresolved in ${relative(ROOT, file)}`).toEqual([])
  })
})
