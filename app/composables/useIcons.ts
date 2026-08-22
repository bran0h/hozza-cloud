interface IconMap {
  rules: { extension: Record<string, string>, mime: Record<string, string>, mime_prefix: Record<string, string> }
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

    // useRequestFetch, not $fetch. During SSR a bare $fetch issues an internal
    // request that carries none of the incoming headers, so the cookie-based
    // Supabase session is absent and the endpoint answers 401.
    const request = import.meta.server ? useRequestFetch() : $fetch

    try {
      map.value = await request<IconMap>('/api/icons')
    }
    catch (err) {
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
      (ext && m.rules.extension[ext])
      || m.rules.mime[mime]
      || m.rules.mime_prefix[mime.split('/')[0] ?? '']
      || m.fallback
    )
  }

  return { map, load, resolve }
}
