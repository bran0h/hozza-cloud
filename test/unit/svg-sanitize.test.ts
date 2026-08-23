import { describe, expect, it } from 'vitest'
import { sanitizeSvg } from '~~/server/utils/svgSanitize'

/**
 * An uploaded icon is served from our own origin and rendered on every page
 * that lists a file. Anything executable that survives this function is stored
 * XSS with a very wide blast radius, so the cases below are the attack, not the
 * happy path.
 */
const wrap = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${inner}</svg>`

describe('sanitizeSvg', () => {
  it('preserves the case of camelCased names, which XML requires', () => {
    const { svg } = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><clipPath id="c"><rect width="4" height="4"/></clipPath><path d="M0 0h1v1H0z" clip-path="url(#c)"/></svg>',
    )
    expect(svg).toContain('viewBox="0 0 16 16"')
    expect(svg).toContain('<clipPath id="c">')
  })

  it('keeps an ordinary icon intact', () => {
    const { svg, removed } = sanitizeSvg(wrap('<path d="M1 1h14v14H1z" fill="#333"/>'))
    expect(svg).toContain('<path')
    expect(svg).toContain('d="M1 1h14v14H1z"')
    expect(svg).toContain('fill="#333"')
    expect(removed).toEqual([])
  })

  it('removes a script element and everything in it', () => {
    const { svg, removed } = sanitizeSvg(
      wrap('<script>fetch("/api/admin/users")</script><path d="M0 0h1v1H0z"/>'),
    )
    expect(svg).not.toContain('script')
    expect(svg).not.toContain('fetch')
    expect(removed).toContain('<script>')
  })

  it('does not let a nested copy close the skip early', () => {
    // </script> inside a string would end a naive skip, letting the tail leak.
    const { svg } = sanitizeSvg(
      wrap('<script><script>alert(1)</script>alert(2)</script><path d="M0 0h1v1H0z"/>'),
    )
    expect(svg).not.toContain('alert')
  })

  it('strips event handlers', () => {
    const { svg, removed } = sanitizeSvg(wrap('<path d="M0 0h1v1H0z" onload="alert(1)"/>'))
    expect(svg).not.toContain('onload')
    expect(svg).toContain('d="M0 0h1v1H0z"')
    expect(removed).toContain('onload handler')
  })

  it('strips a javascript: URL', () => {
    const { svg } = sanitizeSvg(wrap('<use href="javascript:alert(1)"/><path d="M0 0h1v1H0z"/>'))
    expect(svg).not.toContain('javascript')
  })

  it('refuses to reach off-origin', () => {
    const { svg, removed } = sanitizeSvg(
      wrap('<use href="https://evil.test/x.svg#a"/><path d="M0 0h1v1H0z"/>'),
    )
    expect(svg).not.toContain('evil.test')
    expect(removed).toContain('external reference')
    // A local reference is the legitimate case and must survive.
    expect(sanitizeSvg(wrap('<use href="#a"/><path d="M0 0h1v1H0z"/>')).svg).toContain('href="#a"')
  })

  it('drops foreignObject, which is arbitrary HTML in disguise', () => {
    const { svg } = sanitizeSvg(
      wrap(
        '<foreignObject><body><img src=x onerror="alert(1)"></body></foreignObject><path d="M0 0h1v1H0z"/>',
      ),
    )
    expect(svg).not.toContain('onerror')
    expect(svg).not.toContain('foreignObject')
  })

  it('drops a style element, whose CSS can fetch URLs', () => {
    const { svg } = sanitizeSvg(
      wrap('<style>@import url(https://evil.test/x.css)</style><path d="M0 0h1v1H0z"/>'),
    )
    expect(svg).not.toContain('evil.test')
    expect(svg).not.toContain('@import')
  })

  it('rejects entity declarations outright', () => {
    // Billion laughs, and file reads via SYSTEM. No icon needs these.
    expect(() =>
      sanitizeSvg(
        '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
          wrap('<path d="M0 0h1v1H0z"/>'),
      ),
    ).toThrow(/entities/i)
  })

  it('is not fooled by a > inside an attribute value', () => {
    const { svg } = sanitizeSvg(wrap('<path d="M0 0h1v1H0z" fill="#000" class="a>b" onload="x"/>'))
    expect(svg).not.toContain('onload')
    expect(svg).toContain('<path')
  })

  it('rejects something that is not an SVG at all', () => {
    expect(() => sanitizeSvg('<html><body>hi</body></html>')).toThrow()
  })

  it('rejects an SVG with nothing left to draw once cleaned', () => {
    expect(() => sanitizeSvg(wrap('<script>alert(1)</script>'))).toThrow(/nothing left to draw/i)
  })

  it('keeps gradients and their local url() references', () => {
    const { svg } = sanitizeSvg(
      wrap(
        '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="16" height="16" fill="url(#g)"/>',
      ),
    )
    // Case matters: served as image/svg+xml this is parsed as XML, where
    // <lineargradient> is simply an unknown element and the gradient vanishes.
    expect(svg).toContain('<linearGradient id="g">')
    expect(svg).toContain('</linearGradient>')
    expect(svg).toContain('fill="url(#g)"')
  })
})
