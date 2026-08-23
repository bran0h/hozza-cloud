/**
 * Strips everything executable out of an uploaded SVG.
 *
 * An SVG is a document, not an image: it can carry `<script>`, event handlers,
 * `<foreignObject>` with arbitrary HTML, external references, and CSS that
 * fetches URLs. Served from our own origin as a file icon, any of those runs
 * with the app's cookies — an uploaded icon would be stored XSS on every page
 * that lists a file.
 *
 * The approach is an allowlist, not a blocklist. A blocklist of known-bad tags
 * is one obscure element away from being wrong; anything not named here is
 * removed whether or not we thought of it.
 */

/** Drawing and structure only. No animation, no scripting, no embedding. */
const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'pattern',
])

/**
 * Removed with everything inside them. For the rest, dropping just the tag and
 * keeping the children is the friendlier repair, but a `<script>` body kept as
 * text would end up inline in the document.
 */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'foreignobject', 'animate', 'set', 'handler'])

const ALLOWED_ATTRS = new Set([
  'id',
  'class',
  'xmlns',
  'viewbox',
  'width',
  'height',
  'preserveaspectratio',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'transform',
  'd',
  'points',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'patternunits',
  'patterncontentunits',
  'clip-path',
  'clip-rule',
  'mask',
  'text-anchor',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'shape-rendering',
  'vector-effect',
  'href',
  'xlink:href',
])

/*
 * Names are compared lowercased, but SVG is XML and XML is case-sensitive: a
 * standalone .svg served as image/svg+xml and containing `<lineargradient>`
 * simply does not render the gradient. (In an HTML document the parser
 * silently fixes the case, which is exactly why this is easy to miss.)
 */
const CANONICAL_ELEMENT: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
  textpath: 'textPath',
}

const CANONICAL_ATTR: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  patternunits: 'patternUnits',
  patterncontentunits: 'patternContentUnits',
  'xlink:href': 'xlink:href',
}

const canonicalElement = (name: string) => CANONICAL_ELEMENT[name] ?? name
const canonicalAttr = (name: string) => CANONICAL_ATTR[name] ?? name

/** Anything that could reach off-origin or into script. */
const DANGEROUS_VALUE = /(?:javascript|data|vbscript)\s*:/i

export interface SanitizeResult {
  svg: string
  /** What was taken out, for telling the uploader rather than silently altering. */
  removed: string[]
}

interface Tag {
  name: string
  raw: string
  closing: boolean
  selfClosing: boolean
}

/**
 * Splits into tags and text. Quote-aware, because `>` inside an attribute value
 * is legal and a naive `/<[^>]*>/` would cut a tag in half — and half a tag is
 * exactly the kind of thing that slips past a filter.
 */
function* tokenize(src: string): Generator<{ text: string } | { tag: Tag }> {
  let i = 0
  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt === -1) {
      yield { text: src.slice(i) }
      return
    }
    if (lt > i) yield { text: src.slice(i, lt) }

    let j = lt + 1
    let quote: string | null = null
    while (j < src.length) {
      const ch = src[j]!
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      j++
    }

    const raw = src.slice(lt, Math.min(j + 1, src.length))
    const name = /^<\s*\/?\s*([a-zA-Z0-9:_-]+)/.exec(raw)?.[1]?.toLowerCase() ?? ''
    yield {
      tag: {
        name,
        raw,
        closing: /^<\s*\//.test(raw),
        selfClosing: /\/\s*>$/.test(raw),
      },
    }
    i = j + 1
  }
}

/** Rebuilds an opening tag with only the attributes that survived. */
function cleanAttributes(tag: Tag, removed: Set<string>): string {
  const attrs: string[] = []
  const body = tag.raw.replace(/^<\s*[a-zA-Z0-9:_-]+/, '').replace(/\/?\s*>$/, '')

  const attr = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g
  for (const m of body.matchAll(attr)) {
    const name = m[1]!.toLowerCase()
    const value = m[3] ?? m[4] ?? m[5] ?? ''

    if (name.startsWith('on')) {
      removed.add(`${name} handler`)
      continue
    }
    if (!ALLOWED_ATTRS.has(name)) {
      removed.add(`${name} attribute`)
      continue
    }
    if (DANGEROUS_VALUE.test(value)) {
      removed.add(`${name} with a ${value.split(':')[0]!.trim()} URL`)
      continue
    }
    // Only same-document references. An external href in <use> pulls in a
    // remote document, which is a fetch on behalf of whoever views the page.
    if ((name === 'href' || name === 'xlink:href') && !value.startsWith('#')) {
      removed.add('external reference')
      continue
    }
    // url(#id) is a local gradient or clip path; url(http…) is not.
    if (/url\(\s*['"]?(?!#)/i.test(value)) {
      removed.add(`${name} with an external url()`)
      continue
    }
    attrs.push(`${canonicalAttr(name)}="${value.replace(/"/g, '&quot;')}"`)
  }

  const close = tag.selfClosing ? ' />' : '>'
  const name = canonicalElement(tag.name)
  return `<${name}${attrs.length ? ' ' + attrs.join(' ') : ''}${close}`
}

export function sanitizeSvg(input: string): SanitizeResult {
  const removed = new Set<string>()

  // Entity declarations are how an SVG reads /etc/passwd or expands to a
  // gigabyte. No legitimate icon needs one, so their presence is fatal rather
  // than repairable.
  if (/<!ENTITY/i.test(input)) {
    throw createError({ statusCode: 400, message: 'The SVG declares XML entities' })
  }

  let out = ''
  let skipDepth = 0
  let skipping: string | null = null

  for (const token of tokenize(input)) {
    if ('text' in token) {
      if (!skipping) out += token.text
      continue
    }

    const { tag } = token
    if (skipping) {
      // Nested copies of the same element must not close the outer skip early.
      if (tag.name === skipping) {
        if (tag.closing) skipDepth--
        else if (!tag.selfClosing) skipDepth++
        if (skipDepth <= 0) skipping = null
      }
      continue
    }

    // Comments, CDATA and processing instructions carry nothing we need.
    if (tag.raw.startsWith('<!') || tag.raw.startsWith('<?')) continue

    if (DROP_WITH_CONTENT.has(tag.name) || tag.name.startsWith('animate')) {
      removed.add(`<${tag.name}>`)
      if (!tag.closing && !tag.selfClosing) {
        skipping = tag.name
        skipDepth = 1
      }
      continue
    }

    if (!ALLOWED_ELEMENTS.has(tag.name)) {
      // Unknown wrapper: drop the tag, keep whatever it was wrapping.
      removed.add(`<${tag.name}>`)
      continue
    }

    out += tag.closing ? `</${canonicalElement(tag.name)}>` : cleanAttributes(tag, removed)
  }

  const svg = out.trim()
  if (!/^<svg[\s>]/i.test(svg)) {
    throw createError({ statusCode: 400, message: 'That does not look like an SVG' })
  }
  if (!/<(path|rect|circle|ellipse|line|polyline|polygon|text|use|g)\b/i.test(svg)) {
    throw createError({ statusCode: 400, message: 'The SVG has nothing left to draw' })
  }

  return { svg, removed: [...removed] }
}
