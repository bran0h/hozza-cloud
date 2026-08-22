interface IconMap {
  rules: {
    extension: Record<string, string>
    mime: Record<string, string>
    mime_prefix: Record<string, string>
  }
  fallback: string
}

const FALLBACK: IconMap = {
  rules: { extension: {}, mime: {}, mime_prefix: {} },
  fallback: '/icons/filetypes/generic.svg',
}

/**
 * Resolution order, most specific first: extension, then exact mime, then the
 * mime prefix, then a built-in fallback. Mirrors `public.resolve_file_icon`.
 */
export function useIcons() {
  // useState is transferred in the SSR payload, so the client does not refetch.
  const map = useState<IconMap | null>('icon-map', () => null)

  async function load() {
    if (map.value) return map.value

    // Forward the incoming cookie explicitly during SSR. A bare $fetch on the
    // server issues an internal request carrying none of the caller's headers,
    // so the Supabase session is absent and the endpoint answers 401.
    //
    // useRequestFetch() would do this for us, but its return type is generic
    // over every API route and TypeScript gives up resolving that inference
    // ("excessive stack depth") once enough routes exist. useRequestHeaders is
    // the same thing without the type explosion.
    const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined

    try {
      map.value = await $fetch<IconMap>('/api/icons', { headers })
    } catch (err) {
      // Icons are decoration. Losing them should not take down the folder view.
      console.warn('[icons] could not load the icon map, using the default', err)
      map.value = FALLBACK
    }
    return map.value
  }

  function resolve(mimeType: string, extension: string | null): string {
    const m = map.value ?? FALLBACK
    const ext = extension?.toLowerCase()
    const mime = mimeType?.toLowerCase() ?? ''
    return (
      (ext && m.rules.extension[ext]) ||
      m.rules.mime[mime] ||
      m.rules.mime_prefix[mime.split('/')[0] ?? ''] ||
      m.fallback
    )
  }

  return { map, load, resolve }
}
