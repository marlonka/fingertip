import { SaxesParser } from 'saxes';
import { describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { sanitizeSvg } from '../src/security/svgSanitizer.js';

const ALLOWED_TAGS = new Set<string>([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'title',
  'desc',
  'defs',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'marker',
]);

function assertSafeWellFormedSvg(xml: string): void {
  const parser = new SaxesParser({ xmlns: false });
  const errors: Error[] = [];
  const tags: string[] = [];
  const badAttrs: string[] = [];

  parser.on('error', (err) => errors.push(err));
  parser.on('opentag', (tag) => {
    tags.push(tag.name);
    for (const [attrName, attrValue] of Object.entries(tag.attributes)) {
      const lowerName = attrName.toLowerCase();
      if (tag.name === 'svg' && lowerName === 'xmlns' && attrValue === 'http://www.w3.org/2000/svg') {
        continue;
      }
      const lowerVal = attrValue.toLowerCase();
      if (
        lowerName.startsWith('on') ||
        lowerName === 'style' ||
        lowerVal.includes('javascript:') ||
        lowerVal.includes('vbscript:') ||
        lowerVal.includes('data:') ||
        lowerVal.includes('expression(') ||
        lowerVal.includes('http://') ||
        lowerVal.includes('https://')
      ) {
        badAttrs.push(`${tag.name}@${attrName}=${attrValue}`);
      }
    }
  });
  parser.write(xml).close();

  expect(errors).toEqual([]);
  expect(tags.every((tag) => ALLOWED_TAGS.has(tag))).toBe(true);
  expect(badAttrs).toEqual([]);
}

describe('svgSanitizer', () => {
  it('inlines safe CSS cascade rules (inline > #id > .class > tag > xml-attr), prefixes IDs/#refs, tags nonRendered defs, and extracts <15 KB normalized summary', () => {
    const goldenEspressoSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="wallGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#E5E5E5"/>
      <stop offset="100%" stop-color="#CCCCCC"/>
    </linearGradient>
    <clipPath id="heartClip">
      <rect x="0" y="0" width="1024" height="1024"/>
    </clipPath>
    <marker id="flowArrow" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto">
      <path d="M0 0 L8 4 L0 8 Z" fill="#000000"/>
    </marker>
  </defs>
  <style>
    @import url("https://evil.example/leak.css");
    path { fill: #111111; stroke: #222222; stroke-width: 2; }
    .vessel { fill: #333333; stroke: #444444; }
    #aorta { fill: #555555; }
    rect { fill: url(#wallGrad); }
  </style>
  <g id="chambers" transform="translate(10, 20)">
    <rect id="backdrop" x="20" y="30" width="400" height="300"/>
    <path id="aorta" class="vessel" fill="#000000" style="stroke: #666666; background: url(javascript:alert(1));" clip-path="url(#heartClip)" marker-end="url(#flowArrow)" d="M100 100 L500 200 C550 250 600 300 620 400"/>
    <text id="lblAorta" x="512" y="256" font-family="Saans, Inter, sans-serif">Aorta &amp; Valve</text>
  </g>
  <g id="hiddenGuide" display="none">
    <circle id="guideDot" cx="100" cy="100" r="15"/>
  </g>
</svg>`;

    const result = sanitizeSvg(goldenEspressoSvg, { diagramId: 'heart01' });

    assertSafeWellFormedSvg(result.svg);
    expect(result.diagramId).toBe('heart01');
    expect(result.viewBox).toEqual({ x: 0, y: 0, width: 1024, height: 1024 });

    // <style> and inline style="..." must be completely removed
    expect(result.svg).not.toMatch(/<style\b/i);
    expect(result.svg).not.toMatch(/\sstyle=/i);
    expect(result.svg).not.toContain('evil.example');
    expect(result.svg).not.toContain('javascript:');

    // Cascade precedence: #aorta fill from #id (#555555) > .vessel (#333333) > path (#111111) > xml-attr (#000000)
    // Inline style stroke (#666666) > .vessel (#444444) > path (#222222), while tag stroke-width (2) survives
    expect(result.svg).toContain('id="ft_heart01_aorta"');
    expect(result.svg).toContain('fill="#555555"');
    expect(result.svg).toContain('stroke="#666666"');
    expect(result.svg).toContain('stroke-width="2"');

    // Every surviving ID and internal #ref must be prefixed with ft_heart01_
    expect(result.svg).toContain('id="ft_heart01_wallGrad"');
    expect(result.svg).toContain('fill="url(#ft_heart01_wallGrad)"');
    expect(result.svg).toContain('id="ft_heart01_heartClip"');
    expect(result.svg).toContain('clip-path="url(#ft_heart01_heartClip)"');
    expect(result.svg).toContain('id="ft_heart01_flowArrow"');
    expect(result.svg).toContain('marker-end="url(#ft_heart01_flowArrow)"');

    // XML entity re-escaping preserved on text
    expect(result.svg).toContain('Aorta &amp; Valve');

    // nonRendered tagging for <defs>, <clipPath>, <marker>, and display="none" subtrees
    const byId = new Map(result.elements.filter((e) => e.id !== null).map((e) => [e.id, e]));
    expect(byId.get('ft_heart01_heartClip')?.nonRendered).toBe(true);
    expect(byId.get('ft_heart01_flowArrow')?.nonRendered).toBe(true);
    expect(byId.get('ft_heart01_hiddenGuide')?.nonRendered).toBe(true);
    expect(byId.get('ft_heart01_guideDot')?.nonRendered).toBe(true);
    expect(byId.get('ft_heart01_aorta')?.nonRendered).toBe(false);
    expect(byId.get('ft_heart01_lblAorta')?.nonRendered).toBe(false);

    // Extracted texts, direct finalizedClusters, & normalized [0..1000] cluster summary strictly under 15 KB
    expect(result.texts).toHaveLength(1);
    expect(result.texts.at(0)?.text).toBe('Aorta & Valve');
    expect(result.finalizedClusters.length).toBeGreaterThan(0);
    expect(result.finalizedClusters.some((c) => c.id === 'ft_heart01_aorta' && c.strokeWidth === 2)).toBe(true);
    expect(Buffer.byteLength(result.clusterSummaryJson, 'utf8')).toBeLessThan(15_000);
    const parsedSummary = JSON.parse(result.clusterSummaryJson) as {
      clusters: Array<{ b: number[] }>;
      texts: Array<{ x: number; y: number }>;
    };
    expect(parsedSummary.clusters.length).toBeGreaterThan(0);
    for (const cluster of parsedSummary.clusters) {
      for (const coord of cluster.b) {
        expect(coord).toBeGreaterThanOrEqual(0);
        expect(coord).toBeLessThanOrEqual(1000);
      }
    }

    // ID-less Espresso SVGs must expose finalizedClusters with strokeWidth/closed/outerHint/clockPos directly
    const idlessSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">',
      '  <path d="M100 100 L900 100 L900 900 L100 900 Z" fill="none" stroke="#000000" stroke-width="10"/>',
      '  <path d="M400 200 L600 400" fill="none" stroke="#000000" stroke-width="2.5"/>',
      '</svg>',
    ].join('\n');
    const idless = sanitizeSvg(idlessSvg, { diagramId: 'idless1' });
    expect(idless.finalizedClusters).toHaveLength(2);
    expect(idless.finalizedClusters.at(0)?.outerHint).toBe(true);
    expect(idless.finalizedClusters.at(0)?.closed).toBe(true);
    expect(idless.finalizedClusters.at(0)?.strokeWidth).toBe(10);
    expect(idless.finalizedClusters.at(1)?.outerHint).toBe(false);
    expect(idless.finalizedClusters.at(1)?.strokeWidth).toBe(2.5);
    expect(idless.finalizedClusters.at(1)?.clockPos).toBeTruthy();
  });

  const xssVectors: ReadonlyArray<readonly [string, string]> = [
    ['inline script tag', '<svg viewBox="0 0 100 100"><script>alert(1)</script><rect id="ok" width="10" height="10"/></svg>'],
    ['external script href', '<svg viewBox="0 0 100 100"><script href="https://evil.example/p.js"/><rect id="ok" width="10" height="10"/></svg>'],
    ['foreignObject HTML XSS', '<svg viewBox="0 0 100 100"><foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></div></foreignObject><rect id="ok" width="10" height="10"/></svg>'],
    ['embedded iframe', '<svg viewBox="0 0 100 100"><iframe src="https://evil.example"/><rect id="ok" width="10" height="10"/></svg>'],
    ['object javascript payload', '<svg viewBox="0 0 100 100"><object data="javascript:alert(1)"/><rect id="ok" width="10" height="10"/></svg>'],
    ['embed data URI', '<svg viewBox="0 0 100 100"><embed src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="/><rect id="ok" width="10" height="10"/></svg>'],
    ['use with data: SVG URI', '<svg viewBox="0 0 100 100"><use href="data:image/svg+xml;base64,PHN2Zy8+"/><rect id="ok" width="10" height="10"/></svg>'],
    ['use with remote xlink:href', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><use xlink:href="https://evil.example/sprite.svg#x"/><rect id="ok" width="10" height="10"/></svg>'],
    ['image element remote tracker', '<svg viewBox="0 0 100 100"><image href="https://evil.example/pixel.png" width="10" height="10"/><rect id="ok" width="10" height="10"/></svg>'],
    ['feImage SSRF/exfil', '<svg viewBox="0 0 100 100"><filter id="f"><feImage href="https://evil.example/exfil.png"/></filter><rect id="ok" width="10" height="10"/></svg>'],
    ['anchor javascript href', '<svg viewBox="0 0 100 100"><a href="javascript:alert(1)"><circle cx="10" cy="10" r="5"/></a><rect id="ok" width="10" height="10"/></svg>'],
    ['anchor vbscript xlink:href', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><a xlink:href="vbscript:msgbox(1)"><circle cx="10" cy="10" r="5"/></a><rect id="ok" width="10" height="10"/></svg>'],
    ['inline event handlers (mixed case)', '<svg viewBox="0 0 100 100" OnLoAd="alert(1)"><rect id="ok" width="10" height="10" onclick="alert(2)" onfocus="alert(3)" onmouseover="alert(4)"/></svg>'],
    ['SMIL animate href', '<svg viewBox="0 0 100 100"><rect id="ok" width="10" height="10"><animate attributeName="href" values="javascript:alert(1)"/></rect></svg>'],
    ['SMIL animateTransform and animateMotion', '<svg viewBox="0 0 100 100"><rect id="ok" width="10" height="10"><animateTransform attributeName="transform" type="rotate" from="0" to="360"/><animateMotion path="M0 0 L10 10"/></rect></svg>'],
    ['SMIL set event injection', '<svg viewBox="0 0 100 100"><rect id="ok" width="10" height="10"><set attributeName="onmouseover" to="alert(1)"/></rect></svg>'],
    ['style block @import and url(javascript:)', '<svg viewBox="0 0 100 100"><style>@import url(https://evil.example/a.css); rect { fill: url(javascript:alert(1)); stroke: expression(alert(2)); }</style><rect id="ok" width="10" height="10"/></svg>'],
    ['inline style javascript/expression', '<svg viewBox="0 0 100 100"><rect id="ok" width="10" height="10" style="fill: url(javascript:alert(1)); stroke: expression(alert(2)); color: #111111;"/></svg>'],
    ['CDATA script smuggling inside g and text', '<svg viewBox="0 0 100 100"><g><![CDATA[<script>alert(1)</script>]]></g><text x="5" y="10"><![CDATA[<img onerror=alert(1)>]]></text><rect id="ok" width="10" height="10"/></svg>'],
    ['external url() in fill and clip-path', '<svg viewBox="0 0 100 100"><rect id="ok" width="10" height="10" fill="url(https://evil.example/p#a)" clip-path="url(javascript:alert(1))"/></svg>'],
  ];

  it.each(xssVectors)('neutralizes adversarial vector: %s', (_label, maliciousSvg) => {
    const result = sanitizeSvg(maliciousSvg, { diagramId: 'sec1' });

    assertSafeWellFormedSvg(result.svg);
    expect(result.svg).toContain('id="ft_sec1_ok"');

    // Zero active/forbidden elements, CDATA blocks, raw HTML tags, or unsafe URIs survive
    expect(result.svg).not.toMatch(
      /<(?:script|foreignObject|iframe|object|embed|use|image|feImage|style|animate|animateTransform|animateMotion|set|a|img)\b/i
    );
    expect(result.svg).not.toMatch(/(?:javascript:|vbscript:|data:|expression\(|@import|evil\.example)/i);
    expect(result.svg).not.toContain('<![CDATA[');
  });

  const rejectedXmlPayloads: ReadonlyArray<readonly [string, string]> = [
    [
      'XXE external entity DOCTYPE',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 10 10"><text>&xxe;</text></svg>',
    ],
    [
      'Billion Laughs entity expansion',
      '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><svg viewBox="0 0 10 10"><text>&lol2;</text></svg>',
    ],
    [
      'xml-stylesheet processing instruction',
      '<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?><svg viewBox="0 0 10 10"/>',
    ],
    ['non-SVG root element', '<html><body><script>alert(1)</script></body></html>'],
    ['malformed unclosed XML', '<svg viewBox="0 0 10 10"><rect width="5"></svg>'],
  ];

  it.each(rejectedXmlPayloads)('fails closed with 422 on %s', (_label, badPayload) => {
    let thrown: unknown;
    try {
      sanitizeSvg(badPayload);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).status).toBe(422);
  });

  it.each([
    [
      'input > 1.5 MB byte cap',
      `<svg viewBox="0 0 100 100"><desc>${'a'.repeat(1_500_100)}</desc></svg>`,
      413,
      'svg_too_large',
    ],
    [
      '> 5,000 elements cap',
      `<svg viewBox="0 0 100 100">${'<rect width="1" height="1"/>'.repeat(5_001)}</svg>`,
      422,
      'svg_too_many_elements',
    ],
    [
      '> 32 nesting depth cap',
      `<svg viewBox="0 0 100 100">${'<g>'.repeat(33)}<rect width="1" height="1"/>${'</g>'.repeat(33)}</svg>`,
      422,
      'svg_too_deep',
    ],
    [
      '> 32 attributes on single element cap',
      `<svg viewBox="0 0 100 100"><rect ${Array.from({ length: 33 }, (_, i) => `a${String(i)}="1"`).join(' ')}/></svg>`,
      422,
      'svg_too_many_attributes',
    ],
    [
      '> 100,000 char path data cap',
      `<svg viewBox="0 0 100 100"><path d="M0 0 ${'L1 1 '.repeat(20_005)}"/></svg>`,
      422,
      'svg_path_too_large',
    ],
  ] as const)('enforces DoS hard cap: %s', (_label, bombSvg, expectedStatus, expectedCode) => {
    let thrown: unknown;
    try {
      sanitizeSvg(bombSvg);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).status).toBe(expectedStatus);
    expect((thrown as AppError).code).toBe(expectedCode);
  });

  it('strips <marker> when allowInternalMarkers is false and keeps dense map clusterSummaryJson under 15 KB', () => {
    const markerSvg = `<svg viewBox="0 0 100 100"><defs><marker id="m1"><path d="M0 0 L5 5"/></marker></defs><path d="M0 0 L50 50" marker-end="url(#m1)"/></svg>`;
    const stripped = sanitizeSvg(markerSvg, { diagramId: 'nomrk', allowInternalMarkers: false });
    expect(stripped.svg).not.toContain('<marker');
    expect(stripped.strippedElements).toContain('marker');

    // Dense 2,000-element vector map stress test for <15 KB cluster summary budget
    const shapes = Array.from(
      { length: 2_000 },
      (_, i) =>
        `<rect id="tile_${String(i)}" x="${String((i * 17) % 980)}" y="${String((i * 31) % 980)}" width="12" height="12" fill="#000000"/>`
    ).join('');
    const denseSvg = `<svg viewBox="0 0 1000 1000">${shapes}</svg>`;
    const denseResult = sanitizeSvg(denseSvg, { diagramId: 'map2k' });

    expect(Buffer.byteLength(denseResult.clusterSummaryJson, 'utf8')).toBeLessThan(15_000);
    const parsed = JSON.parse(denseResult.clusterSummaryJson) as {
      elementCount: number;
      clusters: Array<{ b: number[] }>;
    };
    expect(parsed.elementCount).toBe(2_001);
    expect(parsed.clusters.length).toBeGreaterThan(0);
    for (const c of parsed.clusters) {
      for (const n of c.b) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(1000);
      }
    }
  });
});
