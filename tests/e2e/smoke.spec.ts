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
    await firstRegionBtn.click();
    await expect(firstRegionBtn).toHaveAttribute('aria-pressed', 'true');

    // TactileSvgCanvas polite ARIA live region and AppShell narration strip both reflect the selected region
    const liveTexts = await page.locator('[aria-live="polite"]').allTextContents();
    const combinedLive = liveTexts.join(' ');
    expect(combinedLive).toContain('Aorta');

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
