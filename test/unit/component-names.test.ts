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

const componentFiles = walk(COMPONENTS_DIR).filter((f) => f.endsWith('.vue'))

/*
 * The names come from Nuxt itself, not from a reimplementation of its rule.
 *
 * This test used to mirror the de-duplication in TypeScript, and got it wrong:
 * it said `share/SharedFile.vue` registers as `SharedFile`, so it flagged the
 * correct `ShareSharedFile` as unresolved — and I "fixed" the working reference
 * into a broken one on its advice.
 *
 * Nuxt drops a directory prefix only when the name begins with that whole
 * segment: `share/ShareModal` → `ShareModal`, but `share/SharedFile` →
 * `ShareSharedFile`, because the first segment there is "Shared", not "Share".
 * Subtleties like that are exactly what should not be guessed at, so the
 * generated manifest is the source of truth.
 */
const MANIFEST = join(ROOT, '.nuxt/components.d.ts')

const registered = new Set(
  [...readFileSync(MANIFEST, 'utf8').matchAll(/^export const (\w+):/gm)]
    .map((m) => m[1]!)
    .filter((name) => !name.startsWith('Lazy')),
)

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
    expect(registered.size).toBeGreaterThan(componentFiles.length - 1)

    // Both halves of the rule, read from the manifest rather than assumed:
    expect(registered.has('ShareModal'), 'a repeated prefix is dropped').toBe(true)
    expect(registered.has('ShareShareModal'), 'and not doubled').toBe(false)
    expect(registered.has('ShareSharedFile'), 'but "Shared" is not "Share"').toBe(true)
    expect(registered.has('BrowserFileCard')).toBe(true)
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
