import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, '..', '..');
const WEB_DIST_DIR = resolve(REPO_ROOT, 'apps', 'web', 'dist');
const WEB_DIST_INDEX = resolve(WEB_DIST_DIR, 'index.html');
const WEB_DIST_ASSETS = resolve(WEB_DIST_DIR, 'assets');

const ALL_ROUTES = [
  '/',
  '/lens',
  '/maps',
  '/commons',
  '/feel/human-heart',
  '/experience',
  '/stage',
  '/download',
] as const;

const MOBILE_DOCK_ROUTES = new Set<string>(['/', '/lens', '/maps', '/commons']);

const FORBIDDEN_CLIENT_SECRETS = [
  'ESPRESSO_API_KEY',
  'GEMINI_API_KEY',
  'GRADIUM_API_KEY',
  'TAVILY_API_KEY',
  'STAGE_HOST_SECRET',
] as const;

const CRITICAL_JS_BUDGET_BYTES = 110 * 1024;
const SAFE_JS_ASSET_RE = /^[A-Za-z0-9._-]+\.js$/;
const EMOJI_RE = /\p{Extended_Pictographic}/u;
const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8L8AAAAASUVORK5CYII=',
  'base64'
);

interface AxeViolationSummary {
  id: string;
  impact: string | null | undefined;
  help: string;
  nodes: string[];
}

function attachRuntimeErrorListeners(page: Page): {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: string[];
} {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpErrors.push(`${String(res.status())} ${new URL(res.url()).pathname}`);
    }
  });

  return { consoleErrors, pageErrors, httpErrors };
}

async function gotoAndSettle(page: Page, route: string): Promise<void> {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page.locator('#root > *').first().waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {
    // Pages with persistent WebSockets (/experience) or animation loops (/stage) may not reach networkidle.
  });
  await page.evaluate(async () => {
    if (document.fonts) {
      await document.fonts.ready;
    }
  });
}

async function analyzeWcag(page: Page): Promise<AxeViolationSummary[]> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();

  return results.violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
    }));
}

function extractCriticalAssetNames(indexHtml: string): string[] {
  const found = new Set<string>();
  const scriptSrcRe = /<script\b[^>]*\bsrc="\/assets\/([^"]+)"/gi;
  const preloadHrefRe = /<link\b[^>]*\brel="modulepreload"[^>]*\bhref="\/assets\/([^"]+)"/gi;
  const preloadHrefAltRe = /<link\b[^>]*\bhref="\/assets\/([^"]+)"[^>]*\brel="modulepreload"/gi;

  for (const regex of [scriptSrcRe, preloadHrefRe, preloadHrefAltRe]) {
    for (const match of indexHtml.matchAll(regex)) {
      const assetName = match[1];
      if (assetName) {
        found.add(assetName);
      }
    }
  }
  return Array.from(found);
}

test.describe('All 8 routes — Runtime, F13 Brand CI & WCAG 2.2 AA', () => {
  for (const route of ALL_ROUTES) {
    test(`${route} renders cleanly with F13 Brand CI invariants and 0 critical/serious axe violations`, async ({
      page,
    }, testInfo) => {
      const { consoleErrors, pageErrors, httpErrors } = attachRuntimeErrorListeners(page);
      const isMobile = testInfo.project.name === 'mobile-chromium';

      await gotoAndSettle(page, route);

      // 1. Runtime cleanliness (soft-assert so F13 Brand CI & axe-core still run on every route)
      expect.soft(pageErrors, `pageerror on ${route}`).toEqual([]);
      expect
        .soft(
          consoleErrors,
          `console.error on ${route} (HTTP >=400: ${httpErrors.join(', ') || 'none'})`
        )
        .toEqual([]);

      // 2. F13 Brand CI DOM assertions (colorScheme, 0px radius, boxShadow none, 0 emojis, 0 '!', 0 horizontal overflow)
      const domAudit = await page.evaluate(() => {
        const rootStyle = window.getComputedStyle(document.documentElement);
        const colorScheme = rootStyle.colorScheme;
        const themeAttr = document.documentElement.dataset.theme ?? '';

        const scrollWidth = document.documentElement.scrollWidth;
        const innerWidth = window.innerWidth;

        const visibleText = document.body.innerText ?? '';

        const radiusViolations: string[] = [];
        const shadowViolations: string[] = [];

        const candidates = document.querySelectorAll<HTMLElement>(
          'button, a, input, textarea, select, [role="button"], [role="slider"], [role="radiogroup"], dialog, article, section, aside, header, footer, nav, main, form, div'
        );

        for (const el of Array.from(candidates)) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) {
            continue;
          }
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') {
            continue;
          }

          const tag = el.tagName.toLowerCase();
          const inputType = tag === 'input' ? (el as HTMLInputElement).type.toLowerCase() : '';
          const isAllowedCircular =
            inputType === 'radio' ||
            el.dataset.fiducial === 'true' ||
            (el.getAttribute('aria-hidden') === 'true' &&
              rect.width <= 12 &&
              rect.height <= 12 &&
              Math.abs(rect.width - rect.height) <= 1);

          if (!isAllowedCircular && style.borderRadius !== '0px') {
            radiusViolations.push(
              `${tag}${el.className ? `.${String(el.className).slice(0, 40)}` : ''}: borderRadius=${style.borderRadius}`
            );
          }

          const isFocusVisible = el.matches(':focus-visible');
          if (!isFocusVisible && style.boxShadow !== 'none') {
            shadowViolations.push(
              `${tag}${el.className ? `.${String(el.className).slice(0, 40)}` : ''}: boxShadow=${style.boxShadow}`
            );
          }
        }

        return {
          colorScheme,
          themeAttr,
          scrollWidth,
          innerWidth,
          visibleText,
          radiusViolations: radiusViolations.slice(0, 10),
          shadowViolations: shadowViolations.slice(0, 10),
        };
      });

      expect.soft(domAudit.themeAttr, `default data-theme on ${route}`).toBe('f13-signature');
      expect.soft(domAudit.colorScheme, `default colorScheme on ${route}`).toBe('light');
      expect.soft(domAudit.radiusViolations, `non-0px borderRadius on ${route}`).toEqual([]);
      expect.soft(domAudit.shadowViolations, `non-none boxShadow on ${route}`).toEqual([]);
      expect
        .soft(domAudit.visibleText.includes('!'), `exclamation mark found in visible text on ${route}`)
        .toBe(false);
      expect
        .soft(EMOJI_RE.test(domAudit.visibleText), `emoji found in visible text on ${route}`)
        .toBe(false);
      expect
        .soft(
          domAudit.scrollWidth,
          `horizontal overflow on ${route} (${domAudit.scrollWidth} > ${domAudit.innerWidth + 1})`
        )
        .toBeLessThanOrEqual(domAudit.innerWidth + 1);

      // 3. Mobile bottom dock >= 48px touch targets on primary workspace routes
      if (isMobile && MOBILE_DOCK_ROUTES.has(route)) {
        const dockLinks = page.locator('nav[aria-label="Workspace tabs"] a');
        await expect.soft(dockLinks).toHaveCount(4);
        const dockBoxes = await dockLinks.evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { text: el.textContent?.trim() ?? '', width: r.width, height: r.height };
          })
        );
        for (const box of dockBoxes) {
          expect
            .soft(box.height, `mobile dock button "${box.text}" height on ${route}`)
            .toBeGreaterThanOrEqual(48);
          expect
            .soft(box.width, `mobile dock button "${box.text}" width on ${route}`)
            .toBeGreaterThanOrEqual(48);
        }
      }

      // 4. WCAG 2.2 AA automated gate on default f13-signature theme
      const violations = await analyzeWcag(page);
      expect
        .soft(
          violations,
          `WCAG 2.2 critical/serious violations on ${route} (f13-signature): ${JSON.stringify(violations, null, 2)}`
        )
        .toEqual([]);
    });
  }
});

test.describe('WCAG 2.2 AAA Theme Switching & OLED Screen Curtain Parity', () => {
  for (const themeId of ['f13-high-contrast-aaa', 'obsidian-gold-aaa'] as const) {
    test(`switching to ${themeId} via AccessibilityDrawer passes WCAG 2.2 with 0 critical/serious violations`, async ({
      page,
    }) => {
      await gotoAndSettle(page, '/');

      await page.getByRole('button', { name: 'Display' }).click();
      const drawer = page.locator('dialog[open]');
      await expect(drawer).toBeVisible({ timeout: 10_000 });

      await drawer.locator(`#ft-theme-${themeId}`).check();
      await expect(page.locator('html')).toHaveAttribute('data-theme', themeId);

      // Audit AccessibilityDrawer itself while open
      const drawerViolations = await analyzeWcag(page);
      expect(
        drawerViolations,
        `WCAG violations in open AccessibilityDrawer (${themeId}): ${JSON.stringify(drawerViolations, null, 2)}`
      ).toEqual([]);

      await drawer.getByRole('button', { name: 'Close' }).click();
      await expect(drawer).toBeHidden();

      // Audit core workbench routes under the selected AAA theme
      for (const route of ['/', '/commons', '/maps'] as const) {
        if (route !== '/') {
          await gotoAndSettle(page, route);
          await expect(page.locator('html')).toHaveAttribute('data-theme', themeId);
        }
        const violations = await analyzeWcag(page);
        expect(
          violations,
          `WCAG violations on ${route} under ${themeId}: ${JSON.stringify(violations, null, 2)}`
        ).toEqual([]);
      }
    });
  }

  test('OLED Screen Curtain keeps live ARIA regions and SVG touch surface active on /', async ({
    page,
  }) => {
    await gotoAndSettle(page, '/');

    await page.getByRole('button', { name: 'Display' }).click();
    const drawer = page.locator('dialog[open]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });

    await drawer.getByRole('button', { name: 'Enable screen curtain' }).click();
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled-screen-curtain');

    const curtainParity = await page.evaluate(() => {
      const bodyBg = window.getComputedStyle(document.body).backgroundColor;
      const liveNodes = Array.from(document.querySelectorAll<HTMLElement>('[aria-live]'));

      const liveRegions = liveNodes.map((node) => {
        let hiddenByAncestor = false;
        let curr: HTMLElement | null = node;
        while (curr) {
          const st = window.getComputedStyle(curr);
          if (
            st.display === 'none' ||
            st.visibility === 'hidden' ||
            curr.getAttribute('aria-hidden') === 'true'
          ) {
            hiddenByAncestor = true;
            break;
          }
          curr = curr.parentElement;
        }
        return {
          ariaLive: node.getAttribute('aria-live'),
          isConnected: node.isConnected,
          hiddenByAncestor,
        };
      });

      const touchSurface = document.querySelector<HTMLElement>('[role="application"]');
      const touchRect = touchSurface?.getBoundingClientRect() ?? null;
      const touchStyle = touchSurface ? window.getComputedStyle(touchSurface) : null;
      const mountedSvg = document.querySelector<SVGSVGElement>('.f13-svg-host svg');

      return {
        bodyBg,
        liveRegions,
        touchSurfaceActive: Boolean(
          touchSurface &&
            touchSurface.isConnected &&
            touchRect &&
            touchRect.width > 100 &&
            touchRect.height > 100 &&
            touchStyle &&
            touchStyle.display !== 'none' &&
            touchStyle.pointerEvents !== 'none'
        ),
        mountedSvgAttached: Boolean(mountedSvg && mountedSvg.isConnected),
      };
    });

    expect(curtainParity.bodyBg).toBe('rgb(0, 0, 0)');
    expect(curtainParity.liveRegions.length).toBeGreaterThanOrEqual(2);
    for (const region of curtainParity.liveRegions) {
      expect(region.isConnected).toBe(true);
      expect(region.hiddenByAncestor).toBe(false);
    }
    expect(curtainParity.touchSurfaceActive).toBe(true);
    expect(curtainParity.mountedSvgAttached).toBe(true);

    // Screen-reader / keyboard recovery button restores the visible theme
    const exitCurtainBtn = page.getByRole('button', { name: 'Disable screen curtain' });
    await expect(exitCurtainBtn).toBeAttached();
    await exitCurtainBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'f13-signature');
  });
});

test.describe('Interactive Touch, Accessible Region List, Export & Register B Specimen', () => {
  test('sanitized SVG mounts cleanly, Accessible Region List updates live narration, and Export compiles Braille SVG', async ({
    page,
  }) => {
    await gotoAndSettle(page, '/');

    // 1. Verify sanitized SVG renders inside TactileSvgCanvas with zero XSS/unsafe constructs
    const svgCheck = await page.evaluate(() => {
      const svg = document.querySelector<SVGSVGElement>('.f13-svg-host svg');
      if (!svg) {
        return { mounted: false, shapeCount: 0, forbiddenTags: 0, unsafeAttrs: [] as string[] };
      }
      const rect = svg.getBoundingClientRect();
      const shapeCount = svg.querySelectorAll(
        'path, circle, ellipse, rect, line, polyline, polygon'
      ).length;
      const forbiddenTags = svg.querySelectorAll(
        'script, foreignObject, iframe, object, embed, style, use, image, animate, animateTransform, animateMotion, set'
      ).length;

      const unsafeAttrs: string[] = [];
      for (const el of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim().toLowerCase();
          if (
            name.startsWith('on') ||
            name === 'style' ||
            val.includes('javascript:') ||
            val.includes('vbscript:') ||
            val.includes('data:')
          ) {
            unsafeAttrs.push(`${el.localName}[${attr.name}=${attr.value}]`);
          }
        }
      }

      return {
        mounted: rect.width > 100 && rect.height > 100,
        shapeCount,
        forbiddenTags,
        unsafeAttrs,
      };
    });

    expect(svgCheck.mounted).toBe(true);
    expect(svgCheck.shapeCount).toBeGreaterThan(0);
    expect(svgCheck.forbiddenTags).toBe(0);
    expect(svgCheck.unsafeAttrs).toEqual([]);

    // 2. Toggle Accessible Region List Mode and click a region button -> live narration updates
    const regionListToggle = page.getByRole('button', { name: 'Region list' });
    await expect(regionListToggle).toHaveAttribute('aria-pressed', 'false');
    await regionListToggle.click();
    await expect(regionListToggle).toHaveAttribute('aria-pressed', 'true');

    const regionSection = page.locator('section[aria-label="Accessible regions"]');
    await expect(regionSection).toBeVisible();

    const firstRegionBtn = regionSection.locator('ul li button[aria-pressed]').first();
    await expect(firstRegionBtn).toBeVisible();
    const aortaRegionBtn = regionSection
      .locator('ul li button[aria-pressed]', {
        has: page.locator('span.font-medium', { hasText: /^Aorta$/ }),
      })
      .first();
    await expect(aortaRegionBtn).toBeVisible();
    await aortaRegionBtn.click();
    await expect(aortaRegionBtn).toHaveAttribute('aria-pressed', 'true');

    // AppShell narration strip reflects the selected region without word-by-word aria-live flooding
    const narrationStrip = page.locator('[data-ft-narration-strip="true"]');
    await expect(narrationStrip).toBeVisible();
    await expect(narrationStrip).toContainText('Aorta');
    await expect(narrationStrip).not.toHaveAttribute('aria-live');

    // 3. Export modal smoke: open Export and generate DIN 32976 Braille SVG preview
    await page.locator('header').getByRole('button', { name: 'Export' }).click();
    const exportDialog = page.locator('dialog[open]');
    await expect(exportDialog).toBeVisible({ timeout: 10_000 });
    await expect(exportDialog.getByRole('heading', { name: 'Export and share' })).toBeVisible();

    await exportDialog.getByRole('button', { name: 'Download Braille SVG' }).click();
    const statusText = await exportDialog.locator('[role="status"]').first().textContent();
    expect(statusText ?? '').toContain('Braille dots');
    await expect(exportDialog.locator('svg script, svg foreignObject')).toHaveCount(0);

    await exportDialog.getByRole('button', { name: 'Close' }).click();
    await expect(exportDialog).toBeHidden();
  });

  test('/feel/human-heart renders Register B specimen tray with 4 inner fiducial dots and eyes-closed veil', async ({
    page,
  }) => {
    await gotoAndSettle(page, '/feel/human-heart');

    // Anti-spoiler eyes-closed invitation before reveal
    await expect(page.getByRole('heading', { name: 'Close your eyes for 15 seconds.' })).toBeVisible();

    // Verify Register B #EFF0ED specimen tray with 4 inner corner fiducial dots
    const trayAudit = await page.evaluate(() => {
      const trays = Array.from(document.querySelectorAll<HTMLElement>('main section')).filter(
        (el) => window.getComputedStyle(el).backgroundColor === 'rgb(239, 240, 237)'
      );
      const tray = trays[0];
      if (!tray) {
        return { found: false, innerDotCount: 0, cornersCovered: 0 };
      }

      const trayRect = tray.getBoundingClientRect();
      const dots = Array.from(tray.querySelectorAll<HTMLElement>(':scope > span[aria-hidden="true"]'))
        .map((dot) => {
          const r = dot.getBoundingClientRect();
          const st = window.getComputedStyle(dot);
          return {
            rect: r,
            borderRadius: st.borderRadius,
            insideTray:
              r.left >= trayRect.left &&
              r.right <= trayRect.right &&
              r.top >= trayRect.top &&
              r.bottom <= trayRect.bottom,
          };
        })
        .filter((d) => d.rect.width >= 4 && d.rect.width <= 8 && d.borderRadius !== '0px');

      const midX = trayRect.left + trayRect.width / 2;
      const midY = trayRect.top + trayRect.height / 2;
      const quadrants = new Set<string>();
      for (const d of dots) {
        if (d.insideTray) {
          quadrants.add(`${d.rect.left < midX ? 'L' : 'R'}-${d.rect.top < midY ? 'T' : 'B'}`);
        }
      }

      return {
        found: true,
        innerDotCount: dots.filter((d) => d.insideTray).length,
        cornersCovered: quadrants.size,
      };
    });

    expect(trayAudit.found).toBe(true);
    expect(trayAudit.innerDotCount).toBe(4);
    expect(trayAudit.cornersCovered).toBe(4);

    // Clicking "Feel plate" opens the sanitized tactile specimen canvas
    await page.getByRole('button', { name: 'Feel plate' }).click();
    await expect(page.locator('.f13-svg-host svg')).toBeVisible();
    await expect(page.locator('.f13-svg-host svg script, .f13-svg-host svg foreignObject')).toHaveCount(0);
  });
});

test.describe('Production Build Budgets & Zero Client Secrets', () => {
  test('critical-path JS bundle <= 110 KB gzipped and vendor-three is NOT eagerly preloaded', ({
    browserName: _browserName,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Build artifact check runs once');

    const indexHtml = readFileSync(WEB_DIST_INDEX, 'utf8');
    const criticalAssets = extractCriticalAssetNames(indexHtml);
    expect(criticalAssets.length).toBeGreaterThan(0);

    const assetsPrefix = WEB_DIST_ASSETS.endsWith(sep) ? WEB_DIST_ASSETS : `${WEB_DIST_ASSETS}${sep}`;
    let totalGzipBytes = 0;

    for (const assetName of criticalAssets) {
      expect(
        assetName.toLowerCase(),
        `vendor-three must stay lazy-loaded and never eagerly preloaded (${assetName})`
      ).not.toContain('three');
      expect(SAFE_JS_ASSET_RE.test(assetName), `unexpected JS asset name: ${assetName}`).toBe(true);

      const fullPath = resolve(WEB_DIST_ASSETS, assetName);
      expect(fullPath.startsWith(assetsPrefix)).toBe(true);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated JS filename within canonicalized apps/web/dist/assets directory.
      const rawBytes = readFileSync(fullPath);
      totalGzipBytes += gzipSync(rawBytes).byteLength;
    }

    expect(
      totalGzipBytes,
      `Critical-path gzipped JS (${totalGzipBytes} B) exceeded 110 KiB (${CRITICAL_JS_BUDGET_BYTES} B): ${criticalAssets.join(', ')}`
    ).toBeLessThanOrEqual(CRITICAL_JS_BUDGET_BYTES);
  });

  test('built client JS bundles contain zero server secret identifiers', ({
    browserName: _browserName,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Build artifact check runs once');

    const assetsPrefix = WEB_DIST_ASSETS.endsWith(sep) ? WEB_DIST_ASSETS : `${WEB_DIST_ASSETS}${sep}`;
    const entries = readdirSync(WEB_DIST_ASSETS).filter((name) => SAFE_JS_ASSET_RE.test(name));
    expect(entries.length).toBeGreaterThan(0);

    const leaks: string[] = [];
    for (const fileName of entries) {
      const fullPath = resolve(WEB_DIST_ASSETS, fileName);
      expect(fullPath.startsWith(assetsPrefix)).toBe(true);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated JS filename within canonicalized apps/web/dist/assets directory.
      const content = readFileSync(fullPath, 'utf8');
      for (const secretName of FORBIDDEN_CLIENT_SECRETS) {
        if (content.includes(secretName)) {
          leaks.push(`${fileName}:${secretName}`);
        }
      }
    }

    expect(leaks, `Forbidden server secrets found in client JS bundles: ${leaks.join(', ')}`).toEqual([]);
  });
});

test.describe('Late-2026 Blind-First Standards Parity', () => {
  test('WCAG 1.4.4 / 1.4.10: rem body floor and zero horizontal overflow at 200% text zoom on 390x844', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, '/');

    // 1. Default f13-signature body font-size floor >= 14px (0.875rem) and scales cleanly at 200% (32px root)
    const sigDefaultFontPx = await page.evaluate(() =>
      Number.parseFloat(window.getComputedStyle(document.body).fontSize)
    );
    expect(sigDefaultFontPx).toBeGreaterThanOrEqual(14);

    const sigZoomAudit = await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
      const bodyFontPx = Number.parseFloat(window.getComputedStyle(document.body).fontSize);
      return {
        bodyFontPx,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(sigZoomAudit.bodyFontPx).toBeGreaterThanOrEqual(28);
    expect(
      sigZoomAudit.scrollWidth,
      `200% zoom overflow on / f13-signature (${String(sigZoomAudit.scrollWidth)} > ${String(sigZoomAudit.innerWidth + 1)})`
    ).toBeLessThanOrEqual(sigZoomAudit.innerWidth + 1);

    const promptInput = page.getByLabel('Diagram prompt');
    const sigPromptFontPx = await promptInput.evaluate((el) =>
      Number.parseFloat(window.getComputedStyle(el).fontSize)
    );
    expect(sigPromptFontPx).toBeGreaterThanOrEqual(24);

    const commonsDockLink = page.locator('nav[aria-label="Workspace tabs"] a', {
      hasText: 'Commons',
    });
    const sigCommonsBox = await commonsDockLink.boundingBox();
    expect(sigCommonsBox).not.toBeNull();
    expect(sigCommonsBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect(
      (sigCommonsBox?.x ?? 0) + (sigCommonsBox?.width ?? 0),
      'Commons dock link clipped off-viewport at 200% zoom (f13-signature)'
    ).toBeLessThanOrEqual(391);

    // 2. Switch to f13-high-contrast-aaa -> body font-size floor >= 16px (1rem) and zero overflow at 200% zoom
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.getByRole('button', { name: 'Display' }).click();
    const drawer = page.locator('dialog[open]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    await drawer.locator('#ft-theme-f13-high-contrast-aaa').check();
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'f13-high-contrast-aaa');

    const aaaDefaultFontPx = await page.evaluate(() =>
      Number.parseFloat(window.getComputedStyle(document.body).fontSize)
    );
    expect(aaaDefaultFontPx).toBeGreaterThanOrEqual(16);

    const aaaZoomAudit = await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
      const bodyFontPx = Number.parseFloat(window.getComputedStyle(document.body).fontSize);
      return {
        bodyFontPx,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(aaaZoomAudit.bodyFontPx).toBeGreaterThanOrEqual(32);
    expect(
      aaaZoomAudit.scrollWidth,
      `200% zoom overflow on / f13-high-contrast-aaa (${String(aaaZoomAudit.scrollWidth)} > ${String(aaaZoomAudit.innerWidth + 1)})`
    ).toBeLessThanOrEqual(aaaZoomAudit.innerWidth + 1);

    const aaaPromptFontPx = await promptInput.evaluate((el) =>
      Number.parseFloat(window.getComputedStyle(el).fontSize)
    );
    expect(aaaPromptFontPx).toBeGreaterThanOrEqual(24);

    const aaaCommonsBox = await commonsDockLink.boundingBox();
    expect(aaaCommonsBox).not.toBeNull();
    expect(aaaCommonsBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect(
      (aaaCommonsBox?.x ?? 0) + (aaaCommonsBox?.width ?? 0),
      'Commons dock link clipped off-viewport at 200% zoom (f13-high-contrast-aaa)'
    ).toBeLessThanOrEqual(391);
  });

  test('OS dark preference auto-inits obsidian-gold-aaa on mobile and forced-colors + reduced-motion pass WCAG 2.2', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachRuntimeErrorListeners(page);

    // Android 16 QPR2 defense: dark OS preference + mobile viewport + fresh localStorage -> obsidian-gold-aaa
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

    await gotoAndSettle(page, '/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'obsidian-gold-aaa');
    const darkColorScheme = await page.evaluate(
      () => window.getComputedStyle(document.documentElement).colorScheme
    );
    expect(darkColorScheme).toBe('dark');

    // forced-colors: active + prefers-reduced-motion: reduce -> 0 runtime errors & 0 critical/serious axe violations
    await page.emulateMedia({
      colorScheme: 'light',
      forcedColors: 'active',
      reducedMotion: 'reduce',
    });
    await gotoAndSettle(page, '/');

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    const forcedColorsViolations = await analyzeWcag(page);
    expect(
      forcedColorsViolations,
      `WCAG violations under forced-colors + reduced-motion: ${JSON.stringify(forcedColorsViolations, null, 2)}`
    ).toEqual([]);
  });

  test('Late-2026 controls parity: 3-layer tactile depth, Speech Rate + Verbosity reload persistence, keyboard Vector/Photo slider, and until-found accordion', async ({
    page,
  }) => {
    // Ensure an aligned photo URL is served under same-origin CSP regardless of static vault vs API hydration
    const injectAlignedPhoto = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      const response = await route.fetch();
      if (!response.ok()) {
        await route.fulfill({ response });
        return;
      }
      const raw = (await response.json()) as Record<string, unknown>;
      const target =
        typeof raw['plate'] === 'object' && raw['plate'] !== null
          ? (raw['plate'] as Record<string, unknown>)
          : raw;
      if (!target['photoUrl']) {
        target['photoUrl'] = '/api/artifacts/human-heart/e2e-photo.png';
      }
      await route.fulfill({
        response,
        contentType: 'application/json',
        body: JSON.stringify(raw),
      });
    };
    await page.route('**/api/artifacts/human-heart', injectAlignedPhoto);
    await page.route('**/plates/human-heart.json', injectAlignedPhoto);
    await page.route('**/api/artifacts/human-heart/e2e-photo.png', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: TINY_PNG_BYTES,
      });
    });

    await gotoAndSettle(page, '/');

    // 1. Prompt input initializes with aria-invalid="false" and no premature error description
    const promptInput = page.getByLabel('Diagram prompt');
    await expect(promptInput).toHaveAttribute('aria-invalid', 'false');
    expect(await promptInput.getAttribute('aria-describedby')).toBeNull();

    // 2. 3-Layer Tactile Depth radiogroup (01 Frame / 02 Regions / 03 Flow)
    const depthGroup = page.getByRole('radiogroup').filter({ hasText: /Frame/i }).first();
    await expect(depthGroup).toBeVisible();
    const frameRadio = depthGroup.getByRole('radio', { name: /Frame/i });
    const regionsRadio = depthGroup.getByRole('radio', { name: /Regions/i });
    const flowRadio = depthGroup.getByRole('radio', { name: /Flow/i });

    await expect(regionsRadio).toBeChecked();
    await expect(page.locator('.f13-svg-host')).toHaveAttribute('data-tactile-depth', 'regions');

    await frameRadio.click();
    await expect(frameRadio).toBeChecked();
    await expect(page.locator('.f13-svg-host')).toHaveAttribute('data-tactile-depth', 'frame');

    await flowRadio.click();
    await expect(flowRadio).toBeChecked();
    await expect(page.locator('.f13-svg-host')).toHaveAttribute('data-tactile-depth', 'flow');

    // 3. AccessibilityDrawer Speech Rate (0.8x-2.5x) & Verbosity (Concise/Detailed) persist across reload
    await page.getByRole('button', { name: 'Display' }).click();
    const drawer = page.locator('dialog[open]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });

    const speechRateSlider = drawer.getByRole('slider', { name: /Speech rate/i });
    await expect(speechRateSlider).toHaveAttribute('min', '0.8');
    await expect(speechRateSlider).toHaveAttribute('max', '2.5');
    await speechRateSlider.fill('1.8');
    await expect(speechRateSlider).toHaveValue('1.8');

    const conciseRadio = drawer.getByRole('radio', { name: /Concise/i });
    const detailedRadio = drawer.getByRole('radio', { name: /Detailed/i });
    await expect(conciseRadio).toBeChecked();
    await drawer.locator('label', { hasText: 'Detailed' }).click();
    await expect(detailedRadio).toBeChecked();

    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    // Reload and verify persistence across sessions
    await gotoAndSettle(page, '/');
    await expect(page.locator('.f13-svg-host')).toHaveAttribute('data-tactile-depth', 'flow');

    await page.getByRole('button', { name: 'Display' }).click();
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    await expect(drawer.getByRole('slider', { name: /Speech rate/i })).toHaveValue('1.8');
    await expect(drawer.getByRole('radio', { name: /Detailed/i })).toBeChecked();
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    // 4. Keyboard-operable Vector <-> Photo split slider (ArrowRight / End / Home update aria-valuenow)
    const splitSlider = page.locator('main [role="slider"]').first();
    await expect(splitSlider).toBeVisible();
    const initialSplit = Number(await splitSlider.getAttribute('aria-valuenow'));
    await splitSlider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(splitSlider).toHaveAttribute('aria-valuenow', String(Math.min(100, initialSplit + 5)));
    await page.keyboard.press('End');
    await expect(splitSlider).toHaveAttribute('aria-valuenow', '100');
    await page.keyboard.press('Home');
    await expect(splitSlider).toHaveAttribute('aria-valuenow', '0');

    // 5. Regions Accordion supports hidden="until-found" and reveals via beforematch
    const untilFoundPanel = page.locator('[hidden="until-found"]').first();
    await expect(untilFoundPanel).toBeAttached();
    const panelId = await untilFoundPanel.getAttribute('id');
    expect(panelId).toBeTruthy();
    const triggerBtn = page.locator(`button[aria-controls="${String(panelId)}"]`);
    await expect(triggerBtn).toHaveAttribute('aria-expanded', 'false');
    await untilFoundPanel.evaluate((el) => {
      el.dispatchEvent(new Event('beforematch', { bubbles: true }));
    });
    await expect(triggerBtn).toHaveAttribute('aria-expanded', 'true');
  });
});

test.describe('Viral Routes & Keynote Stage Parity', () => {
  test('WCAG 1.4.4 / 1.4.10: 200% text zoom reflow across /commons, /feel/human-heart, /experience, /download and Export modal rem scaling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    for (const route of ['/commons', '/feel/human-heart', '/experience', '/download'] as const) {
      await gotoAndSettle(page, route);
      const zoomAudit = await page.evaluate(() => {
        document.documentElement.style.fontSize = '32px';
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      expect(
        zoomAudit.scrollWidth,
        `200% zoom overflow on ${route} (${String(zoomAudit.scrollWidth)} > ${String(zoomAudit.innerWidth + 1)})`
      ).toBeLessThanOrEqual(zoomAudit.innerWidth + 1);
    }

    await gotoAndSettle(page, '/');
    await page.locator('header').getByRole('button', { name: 'Export' }).click();
    const exportDialog = page.locator('dialog[open]');
    await expect(exportDialog).toBeVisible({ timeout: 10_000 });

    const modalDocAudit = await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(modalDocAudit.scrollWidth).toBeLessThanOrEqual(modalDocAudit.innerWidth + 1);

    const a4Radio = exportDialog.getByRole('radio', { name: 'A4' });
    const swellBtn = exportDialog.getByRole('button', { name: /Print swell paper/i });
    await expect(a4Radio).toBeVisible();
    await expect(swellBtn).toBeVisible();

    const a4FontPx = await a4Radio.evaluate((el) =>
      Number.parseFloat(window.getComputedStyle(el).fontSize)
    );
    const swellFontPx = await swellBtn.evaluate((el) =>
      Number.parseFloat(window.getComputedStyle(el).fontSize)
    );
    expect(a4FontPx, 'Export modal A4 radio fontSize must scale >= 24px at 200% zoom').toBeGreaterThanOrEqual(24);
    expect(
      swellFontPx,
      'Export modal Print swell paper fontSize must scale >= 24px at 200% zoom'
    ).toBeGreaterThanOrEqual(24);

    const modalOverflow = await exportDialog.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(
      modalOverflow.scrollWidth,
      `Export modal horizontal overflow at 200% zoom (${String(modalOverflow.scrollWidth)} > ${String(modalOverflow.clientWidth + 1)})`
    ).toBeLessThanOrEqual(modalOverflow.clientWidth + 1);

    const violations = await analyzeWcag(page);
    expect(
      violations,
      `WCAG 2.2 critical/serious violations in Export modal at 200% zoom: ${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);
  });

  test('/stage Keynote Director & Vector X-Ray toggles cleanly with 0 runtime errors and 0 critical/serious axe violations', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors, httpErrors } = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/stage');

    const constellationCanvas = page.locator('main canvas').first();
    const scopeCanvas = page.locator('section[aria-label="Haptic oscilloscope"] canvas');
    await expect(constellationCanvas).toBeVisible();
    await expect(scopeCanvas).toBeVisible();

    const constellationBox = await constellationCanvas.boundingBox();
    const scopeBox = await scopeCanvas.boundingBox();
    expect(constellationBox?.width ?? 0).toBeGreaterThan(100);
    expect(constellationBox?.height ?? 0).toBeGreaterThan(0);
    expect(scopeBox?.width ?? 0).toBeGreaterThan(100);
    expect(scopeBox?.height ?? 0).toBeGreaterThan(40);

    const canvasBuffers = await page.evaluate(() => {
      const stage = document.querySelector<HTMLCanvasElement>('main canvas');
      const scope = document.querySelector<HTMLCanvasElement>(
        'section[aria-label="Haptic oscilloscope"] canvas'
      );
      return {
        stageW: stage?.width ?? 0,
        stageH: stage?.height ?? 0,
        scopeW: scope?.width ?? 0,
        scopeH: scope?.height ?? 0,
      };
    });
    expect(canvasBuffers.stageW).toBeGreaterThanOrEqual(320);
    expect(canvasBuffers.stageH).toBeGreaterThanOrEqual(240);
    expect(canvasBuffers.scopeW).toBeGreaterThanOrEqual(300);
    expect(canvasBuffers.scopeH).toBeGreaterThanOrEqual(64);

    // Locked cross-slice Vector X-Ray contract (button + keyboard X -> aria-pressed)
    const xrayBtn = page.getByRole('button', { name: /Vector X-Ray/i });
    await expect(xrayBtn).toBeVisible();
    const initialPressed = await xrayBtn.getAttribute('aria-pressed');
    expect(initialPressed === 'true' || initialPressed === 'false').toBe(true);
    const toggledPressed = initialPressed === 'true' ? 'false' : 'true';
    await xrayBtn.click();
    await expect(xrayBtn).toHaveAttribute('aria-pressed', toggledPressed);
    await page.keyboard.press('x');
    await expect(xrayBtn).toHaveAttribute('aria-pressed', initialPressed ?? 'false');

    // Phase switch: Dark explore -> Reveal
    const darkExploreRadio = page.getByRole('radio', { name: /Dark explore/i });
    const revealRadio = page.getByRole('radio', { name: /Reveal/i });
    await darkExploreRadio.click();
    await expect(darkExploreRadio).toBeChecked();
    await revealRadio.click();
    await expect(revealRadio).toBeChecked();

    // Heartbeat BPM toggle: 150 BPM
    const bpm150Radio = page.getByRole('radio', { name: /150 BPM/i });
    await bpm150Radio.click();
    await expect(bpm150Radio).toBeChecked();

    // Giant QR overlay toggle: Show QR -> Hide QR (scoped to footer to avoid overlay duplicate)
    const stageFooter = page.locator('footer');
    const showQrBtn = stageFooter.getByRole('button', { name: /Show QR/i });
    await expect(showQrBtn).toBeVisible();
    await showQrBtn.click();
    await expect(page.getByRole('img', { name: /Audience join QR code/i })).toBeVisible();

    const hideQrBtn = stageFooter.getByRole('button', { name: /Hide QR/i });
    await expect(hideQrBtn).toBeVisible();
    await hideQrBtn.click();
    await expect(page.getByRole('img', { name: /Audience join QR code/i })).toBeHidden();
    await expect(stageFooter.getByRole('button', { name: /Show QR/i })).toBeVisible();

    expect(pageErrors, 'pageerror on /stage director controls').toEqual([]);
    expect(
      consoleErrors,
      `console.error on /stage director controls (HTTP >=400: ${httpErrors.join(', ') || 'none'})`
    ).toEqual([]);

    const violations = await analyzeWcag(page);
    expect(
      violations,
      `WCAG 2.2 critical/serious violations on /stage: ${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);
  });

  test('/experience Audience Phone Dark Explore mounts OLED #000000 tactile SVG stage cleanly', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors, httpErrors } = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/experience');

    const practiceBtn = page.getByRole('button', { name: /Practice|Test tactile surface/i });
    await expect(practiceBtn).toBeVisible();
    await practiceBtn.click();

    const darkMain = page.locator('main').first();
    await expect(darkMain).toBeVisible();
    const darkBg = await darkMain.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(darkBg).toBe('rgb(0, 0, 0)');

    const tactileSvg = page.locator('.f13-svg-host svg').first();
    await expect(tactileSvg).toBeVisible({ timeout: 10_000 });

    const svgStage = await page.evaluate(() => {
      const svg = document.querySelector<SVGSVGElement>('.f13-svg-host svg');
      const touchSurface = document.querySelector<HTMLElement>('[role="application"]');
      const rect = svg?.getBoundingClientRect() ?? null;
      const surfaceRect = touchSurface?.getBoundingClientRect() ?? null;
      const shapeCount = svg
        ? svg.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon').length
        : 0;
      return {
        svgConnected: Boolean(svg && svg.isConnected),
        svgWidth: rect?.width ?? 0,
        svgHeight: rect?.height ?? 0,
        surfaceWidth: surfaceRect?.width ?? 0,
        surfaceHeight: surfaceRect?.height ?? 0,
        shapeCount,
      };
    });

    expect(svgStage.svgConnected).toBe(true);
    expect(svgStage.svgWidth).toBeGreaterThan(100);
    expect(svgStage.svgHeight).toBeGreaterThan(100);
    expect(svgStage.surfaceWidth).toBeGreaterThan(100);
    expect(svgStage.surfaceHeight).toBeGreaterThan(100);
    expect(svgStage.shapeCount).toBeGreaterThan(0);

    expect(pageErrors, 'pageerror on /experience dark explore').toEqual([]);
    expect(
      consoleErrors,
      `console.error on /experience dark explore (HTTP >=400: ${httpErrors.join(', ') || 'none'})`
    ).toEqual([]);
  });
});

test.describe('Blind-Native Navigation & Spatial Conventions', () => {
  test('AppleVis / NFB navigation parity: skip to tactile plate, dynamic document.title, and action-first nav labels', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const navSelector = isMobile ? 'nav[aria-label="Workspace tabs"]' : 'nav[aria-label="Primary"]';

    await gotoAndSettle(page, '/');

    // 1. Skip-to-tactile-plate skip link targets live #tactile-plate stage
    const skipToPlate = page.locator('a[href="#tactile-plate"]');
    await expect(skipToPlate).toBeAttached();
    await expect(skipToPlate).toHaveText(/Skip to tactile plate/i);
    await expect(page.locator('#tactile-plate')).toBeVisible();

    // 2. Clean h1 -> h2 Rotor landmarks & action-first preset buttons (decorative 01 hidden)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 2, name: 'Tactile plate' })).toBeAttached();
    await expect(page.getByRole('heading', { level: 2, name: 'Ask about this plate' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Regions' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Human heart', exact: true })).toBeVisible();

    // 3. Decorative tab indices (01)-(04) are aria-hidden="true" so nav accessible names start with action word
    const navIndexAudit = await page.evaluate(() => {
      const links = Array.from(
        document.querySelectorAll<HTMLAnchorElement>(
          'nav[aria-label="Primary"] a, nav[aria-label="Workspace tabs"] a'
        )
      );
      const unhiddenIndices: string[] = [];
      for (const link of links) {
        const spans = Array.from(link.querySelectorAll<HTMLElement>('span'));
        for (const span of spans) {
          const text = span.textContent?.trim() ?? '';
          if (/^\(\d{2}\)$/.test(text) && span.getAttribute('aria-hidden') !== 'true') {
            unhiddenIndices.push(`${link.getAttribute('href') ?? ''}:${text}`);
          }
        }
      }
      return { linkCount: links.length, unhiddenIndices };
    });
    expect(navIndexAudit.linkCount).toBe(8);
    expect(navIndexAudit.unhiddenIndices).toEqual([]);

    const visibleNav = page.locator(navSelector);
    for (const label of ['Explore', 'Lens', 'Maps', 'Commons'] as const) {
      await expect(visibleNav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }

    // 4. Dynamic document.title updates across / -> /lens -> /maps -> /commons
    await expect(page).toHaveTitle(/Explore.*Fingertip/i);

    await visibleNav.getByRole('link', { name: 'Lens', exact: true }).click();
    await expect(page).toHaveURL(/\/lens$/);
    await expect(page).toHaveTitle(/Lens.*Fingertip/i);

    await visibleNav.getByRole('link', { name: 'Maps', exact: true }).click();
    await expect(page).toHaveURL(/\/maps$/);
    await expect(page).toHaveTitle(/Maps.*Fingertip/i);

    await visibleNav.getByRole('link', { name: 'Commons', exact: true }).click();
    await expect(page).toHaveURL(/\/commons$/);
    await expect(page).toHaveTitle(/Commons.*Fingertip/i);
  });

  test('Desmos/MAIDR canvas keyboard stepper and VoiceVista sensory bar (Overview, Tour, Around me)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors, httpErrors } = attachRuntimeErrorListeners(page);

    await gotoAndSettle(page, '/');

    // 1. Focus #tactile-plate stage and step through perceptual regions via ArrowRight
    const plateStage = page
      .locator('#tactile-plate [data-ft-plate-stage="true"], #tactile-plate[tabindex="0"], #tactile-plate [tabindex="0"]')
      .first();
    await expect(plateStage).toBeVisible();
    await plateStage.focus();
    await page.keyboard.press('ArrowRight');

    const expandedRegionBtn = page.locator('aside button[aria-expanded="true"]');
    await expect(expandedRegionBtn).toHaveCount(1);
    const firstRegionLabel = (await expandedRegionBtn.first().textContent())?.trim() ?? '';
    expect(firstRegionLabel.length).toBeGreaterThan(0);

    await page.keyboard.press('ArrowRight');
    await expect(expandedRegionBtn).toHaveCount(1);
    await expect(expandedRegionBtn.first()).not.toHaveText(firstRegionLabel);

    // 2. VoiceVista sensory controls: Tour toggle (aria-pressed), Overview, and Around me
    const main = page.locator('main');
    const overviewBtn = main.getByRole('button', { name: /^Overview$/i });
    const tourBtn = main.getByRole('button', { name: /^Tour$/i });
    const aroundMeBtn = main.getByRole('button', { name: /^Around me$/i });

    await expect(overviewBtn).toBeVisible();
    await expect(tourBtn).toBeVisible();
    await expect(aroundMeBtn).toBeVisible();

    await expect(tourBtn).toHaveAttribute('aria-pressed', 'false');
    await tourBtn.click();
    await expect(tourBtn).toHaveAttribute('aria-pressed', 'true');
    await tourBtn.click();
    await expect(tourBtn).toHaveAttribute('aria-pressed', 'false');

    await overviewBtn.click();
    await aroundMeBtn.click();

    expect(pageErrors, 'pageerror during canvas keyboard stepper & sensory bar').toEqual([]);
    expect(
      consoleErrors,
      `console.error during canvas keyboard stepper & sensory bar (HTTP >=400: ${httpErrors.join(', ') || 'none'})`
    ).toEqual([]);
  });

  test('Touch and keyboard guide modal opens via ?, passes WCAG 2.2 axe, and closes via Escape', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors, httpErrors } = attachRuntimeErrorListeners(page);

    await gotoAndSettle(page, '/');

    await page.keyboard.press('?');
    const helpDialog = page.locator('dialog[open]');
    await expect(helpDialog).toBeVisible({ timeout: 10_000 });

    await expect(helpDialog).toContainText(/Magic Tap/i);
    await expect(helpDialog).toContainText(/Screen Curtain/i);
    await expect(helpDialog).toContainText(/Around me/i);

    const violations = await analyzeWcag(page);
    expect(
      violations,
      `WCAG 2.2 critical/serious violations in GesturesHelpModal: ${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(helpDialog).toBeHidden();

    expect(pageErrors, 'pageerror in GesturesHelpModal').toEqual([]);
    expect(
      consoleErrors,
      `console.error in GesturesHelpModal (HTTP >=400: ${httpErrors.join(', ') || 'none'})`
    ).toEqual([]);
  });
});
