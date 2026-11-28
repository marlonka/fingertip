# Test Audit — Concrete Before / After Examples

Use these examples to calibrate `DELETE`, `MERGE`, `TIGHTEN`, and `KEEP` decisions on this codebase.

---

## 1. Mock Mirror -> DELETE or Rewrite Against Real Boundary

**Bad (`DELETE` or `TIGHTEN`):** Mocks `fetch`, calls wrapper, asserts the mock was called with the input you just passed. Passes even if SSRF checks, timeouts, or error mapping are completely broken.

```ts
// LOW VALUE: mirrors implementation, proves nothing about real contracts
it('calls fetch with prompt', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), { status: 200 }),
  );
  await callEspresso({ prompt: 'human heart' });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});
```

**Good (`KEEP`):** Tests a real invariant or failure mode that could silently break production or security.

```ts
// HIGH VALUE: catches Drawing-only modality violation and SSRF / remote-URL forwarding
it('rejects remote https:// reference images and strips image_url for diagram requests', async () => {
  await expect(
    buildEspressoPayload({
      mode: 'drawing',
      prompt: 'human heart',
      imageUrl: 'https://attacker.example/heart.png',
    }),
  ).rejects.toThrow(/remote/i);

  const diagramPayload = await buildEspressoPayload({
    mode: 'diagram',
    prompt: 'cardiac cycle',
    captureId: 'valid-capture-id',
  });
  expect(diagramPayload.messages.at(-1)?.content).toBeTypeOf('string');
});
```

---

## 2. Fragmented Boilerplate -> MERGE Into One Boundary Table

**Bad (`MERGE`):** Six separate `it(...)` blocks testing near-identical SVG XSS tags one by one, plus weak `not.toContain('<script')` assertions that miss attribute/URI smuggling.

**Good (`KEEP`):** One dense, mutation-sensitive table asserting both **stripping** AND **valid geometry preservation**.

```ts
it.each([
  ['script element', '<svg><script>alert(1)</script><path d="M0 0L10 10"/></svg>'],
  ['foreignObject', '<svg><foreignObject><iframe src="https://evil.example"/></foreignObject><path d="M0 0L10 10"/></svg>'],
  ['event handler', '<svg><path d="M0 0L10 10" onload="alert(1)"/></svg>'],
  ['SMIL animate', '<svg><path d="M0 0L10 10"><animate attributeName="d"/></path></svg>'],
  ['javascript URI', '<svg><a href="javascript:alert(1)"><path d="M0 0L10 10"/></a></svg>'],
  ['XXE doctype', '<!DOCTYPE svg [<!ENTITY xxe "boom">]><svg><path d="M0 0L10 10"/></svg>'],
])('strips %s while preserving safe vector geometry', (_label, maliciousSvg) => {
  const out = sanitizeSvg(maliciousSvg, 'demo1');
  expect(out).not.toMatch(/script|foreignObject|iframe|onload|animate|javascript:|DOCTYPE|ENTITY/i);
  expect(out).toContain('<path d="M0 0L10 10"');
});
```

---

## 3. Constant / Type / Library Tests -> DELETE

All of these fail Gate 1 (Real Bug Gate) and should be **deleted outright**:

```ts
// DELETE: tests hardcoded constant against itself
it('uses F13 paper white background', () => {
  expect(F13_BRAND_SEED.colors.bg).toBe('#FFFFFF');
});

// DELETE: tests Zod's built-in primitive validation, not our domain rules
it('rejects non-string prompt', () => {
  expect(exploreRequestSchema.safeParse({ prompt: 123 }).success).toBe(false);
});

// DELETE: tests static React presentation markup / Tailwind classes
it('renders Explore heading with sharp corners', () => {
  render(<ExplorePage />);
  expect(screen.getByText('Explore')).toHaveClass('rounded-none');
});
```

> Why? TypeScript (`tsc -b`), CSS/token definitions, and Playwright F13 visual assertions (`borderRadius === '0px'`) already enforce these far more faithfully without bloating the unit suite.

---

## 4. Weak Smoke Assertion -> TIGHTEN Into Real Invariant

**Bad (`TIGHTEN`):** Would still pass if the Braille encoder returned garbage coordinates or wrong ink color.

```ts
it('generates braille svg', () => {
  const svg = renderBrailleLabel('Herz');
  expect(svg).toBeDefined();
  expect(svg.length).toBeGreaterThan(0);
});
```

**Good (`KEEP`):** Enforces the exact DIN 32976 / ISO 17351 physical geometry required for tactile legibility on swell paper.

```ts
it('encodes German umlauts using DIN 32976 pitch and pure #000000 ink', () => {
  const cells = encodeBrailleDots('Öl', { lang: 'de' });
  expect(cells).toHaveLength(2);
  // Cell 2 starts at exact 6.0 mm Marburg-Medium cell pitch
  expect(cells[1].originXMm - cells[0].originXMm).toBeCloseTo(6.0, 3);
  const svg = renderBrailleSvg(cells);
  expect(svg).toContain('fill="#000000"');
  expect(svg).toContain('r="0.6"');
});
```
