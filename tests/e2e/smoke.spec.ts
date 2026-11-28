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

interface RuntimeErrorTracker {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: string[];
}

function attachRuntimeErrorListeners(page: Page): RuntimeErrorTracker {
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

function assertNoRuntimeErrors(
  tracker: RuntimeErrorTracker,
  context: string,
  options: { soft?: boolean } = {}
): void {
  const check = options.soft ? expect.soft : expect;
  check(tracker.pageErrors, `pageerror on ${context}`).toEqual([]);
  check(
    tracker.consoleErrors,
    `console.error on ${context} (HTTP >=400: ${tracker.httpErrors.join(', ') || 'none'})`
  ).toEqual([]);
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

async function assertReflowAt200PercentZoom(
  page: Page,
  contextLabel: string,
  options: { minBodyFontPx?: number } = {}
): Promise<{ bodyFontPx: number; scrollWidth: number; innerWidth: number }> {
  const audit = await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
    const bodyFontPx = Number.parseFloat(window.getComputedStyle(document.body).fontSize);
    return {
      bodyFontPx,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });

  if (options.minBodyFontPx !== undefined) {
    expect(
      audit.bodyFontPx,
      `200% zoom body fontSize on ${contextLabel}`
    ).toBeGreaterThanOrEqual(options.minBodyFontPx);
  }
  expect(
    audit.scrollWidth,
    `200% zoom overflow on ${contextLabel} (${String(audit.scrollWidth)} > ${String(audit.innerWidth + 1)})`
  ).toBeLessThanOrEqual(audit.innerWidth + 1);

  return audit;
}

async function assertGesturesHelpModal(
  page: Page,
  options: { runAxe?: boolean } = {}
): Promise<void> {
  await page.keyboard.press('?');
  const helpDialog = page.locator('dialog[open]');
  await expect(helpDialog).toBeVisible({ timeout: 10_000 });
  await expect(
    helpDialog.getByRole('heading', { name: 'Touch & keyboard guide' })
  ).toBeVisible();
  await expect(helpDialog).toContainText(/Magic Tap/i);
  await expect(helpDialog).toContainText(/Screen Curtain/i);
  await expect(helpDialog).toContainText(/Around me/i);
  await expect(helpDialog).toContainText(/directional sonar beacon/i);
  await expect(helpDialog).not.toContainText(/Sonoice/i);
  await expect(helpDialog).not.toContainText(/500%\s*zoom/i);

  if (options.runAxe) {
    const violations = await analyzeWcag(page);
    expect(
      violations,
      `WCAG 2.2 critical/serious violations in GesturesHelpModal: ${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);
  }

  await page.keyboard.press('Escape');
  await expect(helpDialog).toBeHidden();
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
      const runtimeErrors = attachRuntimeErrorListeners(page);
      const isMobile = testInfo.project.name === 'mobile-chromium';

      await gotoAndSettle(page, route);

      // 1. Runtime cleanliness & single global live-region pair (soft-assert so Brand CI & axe still run)
      assertNoRuntimeErrors(runtimeErrors, route, { soft: true });
      await expect.soft(page.locator('#ft-live-polite')).toHaveCount(1);
      await expect.soft(page.locator('#ft-live-assertive')).toHaveCount(1);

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
        const dockLinks = page.getByRole('navigation', { name: 'Workspace tabs' }).getByRole('link');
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
      const runtimeErrors = attachRuntimeErrorListeners(page);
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

      assertNoRuntimeErrors(runtimeErrors, `theme switch (${themeId})`);
    });
  }

  test('OLED Screen Curtain keeps live ARIA regions and SVG touch surface active on /', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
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

      const touchSurface = document.querySelector<HTMLElement>('[data-ft-plate-stage="true"]');
      const touchRect = touchSurface?.getBoundingClientRect() ?? null;
      const touchStyle = touchSurface ? window.getComputedStyle(touchSurface) : null;
      const mountedSvg = document.querySelector<SVGSVGElement>('[data-tactile-depth] svg');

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

    assertNoRuntimeErrors(runtimeErrors, 'OLED Screen Curtain parity');
  });
});

test.describe('Interactive Touch, Accessible Region List, Export & Register B Specimen', () => {
  test('sanitized SVG mounts cleanly, Accessible Region List updates live narration, and Export compiles Braille SVG', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/');

    // 1. Verify sanitized SVG renders inside TactileSvgCanvas with zero XSS/unsafe constructs
    const svgCheck = await page.evaluate(() => {
      const svg = document.querySelector<SVGSVGElement>('[data-tactile-depth] svg');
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

    // 2. Toggle Accessible Region List Mode and click Aorta -> live narration updates cleanly without stutter
    const regionListToggle = page.getByRole('button', { name: 'Region list' });
    await expect(regionListToggle).toHaveAttribute('aria-pressed', 'false');
    await regionListToggle.click();
    await expect(regionListToggle).toHaveAttribute('aria-pressed', 'true');

    const regionSection = page.getByRole('region', { name: 'Accessible regions' });
    await expect(regionSection).toBeVisible();

    const firstRegionBtn = regionSection.locator('button[aria-pressed]').first();
    await expect(firstRegionBtn).toBeVisible();
    const aortaRegionBtn = regionSection
      .getByRole('button', { name: /^Aorta\b/i })
      .first();
    await expect(aortaRegionBtn).toBeVisible();
    await aortaRegionBtn.click();
    await expect(aortaRegionBtn).toHaveAttribute('aria-pressed', 'true');

    // AppShell narration strip reflects the selected region without word-by-word aria-live flooding or label stutter
    const narrationStrip = page.locator('[data-ft-narration-strip="true"]');
    await expect(narrationStrip).toBeVisible();
    await expect(narrationStrip).toContainText('Aorta');
    await expect(narrationStrip).not.toContainText(/\bo clock\b/i);
    await expect(narrationStrip).not.toContainText(/Aorta\. Aorta\b/i);
    await expect(narrationStrip).not.toContainText(/Aorta\. \d{1,2} o'clock\. Aorta\b/i);
    await expect(narrationStrip).not.toHaveAttribute('aria-live');

    // 3. ExplorePage has ONE Export button (sticky header only) and compiles DIN 32976 Braille SVG
    await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(1);
    await page.getByRole('banner').getByRole('button', { name: 'Export', exact: true }).click();
    const exportDialog = page.locator('dialog[open]');
    await expect(exportDialog).toBeVisible({ timeout: 10_000 });
    await expect(exportDialog.getByRole('heading', { name: 'Export and share' })).toBeVisible();

    await exportDialog.getByRole('button', { name: 'Download Braille SVG' }).click();
    const statusText = await exportDialog.getByRole('status').first().textContent();
    expect(statusText ?? '').toContain('Braille dots');
    await expect(exportDialog.locator('svg script, svg foreignObject')).toHaveCount(0);

    await exportDialog.getByRole('button', { name: 'Close' }).click();
    await expect(exportDialog).toBeHidden();

    assertNoRuntimeErrors(runtimeErrors, 'interactive SVG, Region List & Export');
  });

  test('/feel/human-heart renders Register B specimen tray, focuses stage on Feel plate, exposes unclipped Region List, and supports ArrowRight & ?', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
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

    // Clicking "Feel plate" opens the sanitized tactile specimen canvas and moves focus to the stage
    await page.getByRole('button', { name: 'Feel plate' }).click();
    const plateStage = page.locator('[data-ft-plate-stage="true"]');
    await expect(plateStage).toBeVisible();
    await expect(plateStage).toBeFocused();
    await expect(page.locator('[data-tactile-depth] svg')).toBeVisible();
    await expect(
      page.locator('[data-tactile-depth] svg script, [data-tactile-depth] svg foreignObject')
    ).toHaveCount(0);

    // Full blind-native sensory chrome is active on /feel/human-heart
    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: /^Overview$/i })).toBeVisible();
    await expect(main.getByRole('button', { name: /^Tour$/i })).toBeVisible();
    await expect(main.getByRole('button', { name: /^Around me$/i })).toBeVisible();

    // Accessible Region List buttons must be visible and unclipped by any overflow:hidden container
    const regionListToggle = page.getByRole('button', { name: 'Region list' });
    if ((await regionListToggle.getAttribute('aria-pressed')) !== 'true') {
      await regionListToggle.click();
    }
    await expect(regionListToggle).toHaveAttribute('aria-pressed', 'true');

    const regionSection = page.getByRole('region', { name: 'Accessible regions' });
    await expect(regionSection).toBeVisible();
    const regionButtons = regionSection.locator('button[aria-pressed]');
    expect(await regionButtons.count()).toBeGreaterThan(0);
    await expect(regionButtons.first()).toBeVisible();
    await expect(regionButtons.last()).toBeVisible();

    const clipViolations = await regionButtons.evaluateAll((buttons) => {
      const problems: string[] = [];
      for (const btn of buttons) {
        const rect = btn.getBoundingClientRect();
        if (rect.width < 44 || rect.height < 44) {
          problems.push(
            `undersized:${btn.textContent?.trim().slice(0, 24) ?? ''}:${String(Math.round(rect.width))}x${String(Math.round(rect.height))}`
          );
          continue;
        }
        let ancestor = btn.parentElement;
        while (ancestor && ancestor !== document.body) {
          const style = window.getComputedStyle(ancestor);
          if (style.overflowY === 'hidden' || style.overflowY === 'clip') {
            const ancestorRect = ancestor.getBoundingClientRect();
            if (rect.top >= ancestorRect.bottom - 1 || rect.bottom > ancestorRect.bottom + 2) {
              problems.push(`clipped:${btn.textContent?.trim().slice(0, 24) ?? ''}`);
              break;
            }
          }
          ancestor = ancestor.parentElement;
        }
      }
      return problems;
    });
    expect(clipViolations, 'Accessible Region List buttons must not be clipped on /feel/human-heart').toEqual(
      []
    );

    // ArrowRight on the tactile stage advances the active region cleanly
    await plateStage.focus();
    await expect(plateStage).toBeFocused();
    await page.keyboard.press('ArrowRight');
    const pressedRegion = regionSection.getByRole('button', { pressed: true });
    await expect(pressedRegion).toHaveCount(1);
    const firstActiveLabel = (await pressedRegion.first().textContent())?.trim() ?? '';
    expect(firstActiveLabel.length).toBeGreaterThan(0);

    await page.keyboard.press('ArrowRight');
    await expect(pressedRegion).toHaveCount(1);
    await expect(pressedRegion.first()).not.toHaveText(firstActiveLabel);

    // ? opens Touch & keyboard guide on /feel/human-heart without jargon
    await assertGesturesHelpModal(page);

    assertNoRuntimeErrors(runtimeErrors, '/feel/human-heart specimen');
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
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, '/');

    const promptInput = page.getByLabel('Diagram prompt');
    const commonsDockLink = page
      .getByRole('navigation', { name: 'Workspace tabs' })
      .getByRole('link', { name: 'Commons', exact: true });

    const assertExploreZoomIntegrity = async (themeLabel: string, defaultMinPx: number, zoomMinPx: number) => {
      const defaultFontPx = await page.evaluate(() =>
        Number.parseFloat(window.getComputedStyle(document.body).fontSize)
      );
      expect(defaultFontPx).toBeGreaterThanOrEqual(defaultMinPx);

      await assertReflowAt200PercentZoom(page, `/ (${themeLabel})`, { minBodyFontPx: zoomMinPx });

      const promptFontPx = await promptInput.evaluate((el) =>
        Number.parseFloat(window.getComputedStyle(el).fontSize)
      );
      expect(promptFontPx).toBeGreaterThanOrEqual(24);

      const commonsBox = await commonsDockLink.boundingBox();
      expect(commonsBox).not.toBeNull();
      expect(commonsBox?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect(
        (commonsBox?.x ?? 0) + (commonsBox?.width ?? 0),
        `Commons dock link clipped off-viewport at 200% zoom (${themeLabel})`
      ).toBeLessThanOrEqual(391);
    };

    // 1. Default f13-signature body font-size floor >= 14px (0.875rem) and scales cleanly at 200%
    await assertExploreZoomIntegrity('f13-signature', 14, 28);

    // 2. Switch to f13-high-contrast-aaa -> body font-size floor >= 16px (1rem) and zero overflow at 200%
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

    await assertExploreZoomIntegrity('f13-high-contrast-aaa', 16, 32);

    assertNoRuntimeErrors(runtimeErrors, '200% zoom reflow on /');
  });

  test('OS dark preference auto-inits obsidian-gold-aaa on mobile and forced-colors + reduced-motion pass WCAG 2.2', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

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

    assertNoRuntimeErrors(runtimeErrors, 'forced-colors + reduced-motion');
    const forcedColorsViolations = await analyzeWcag(page);
    expect(
      forcedColorsViolations,
      `WCAG violations under forced-colors + reduced-motion: ${JSON.stringify(forcedColorsViolations, null, 2)}`
    ).toEqual([]);
  });

  test('Late-2026 controls parity: 3-layer tactile depth, Speech Rate + Verbosity reload persistence, keyboard Vector/Photo slider, and until-found accordion', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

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
    const depthGroup = page.getByRole('radiogroup', { name: /Tactile depth layer/i });
    await expect(depthGroup).toBeVisible();
    const frameRadio = depthGroup.getByRole('radio', { name: /Frame/i });
    const regionsRadio = depthGroup.getByRole('radio', { name: /Regions/i });
    const flowRadio = depthGroup.getByRole('radio', { name: /Flow/i });
    const svgHost = page.locator('[data-ft-plate-stage="true"] [data-tactile-depth]');

    await expect(regionsRadio).toBeChecked();
    await expect(svgHost).toHaveAttribute('data-tactile-depth', 'regions');

    await frameRadio.click();
    await expect(frameRadio).toBeChecked();
    await expect(svgHost).toHaveAttribute('data-tactile-depth', 'frame');

    await flowRadio.click();
    await expect(flowRadio).toBeChecked();
    await expect(svgHost).toHaveAttribute('data-tactile-depth', 'flow');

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
    await drawer.getByText('Detailed', { exact: true }).click();
    await expect(detailedRadio).toBeChecked();

    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    // Reload and verify persistence across sessions
    await gotoAndSettle(page, '/');
    await expect(svgHost).toHaveAttribute('data-tactile-depth', 'flow');

    await page.getByRole('button', { name: 'Display' }).click();
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    await expect(drawer.getByRole('slider', { name: /Speech rate/i })).toHaveValue('1.8');
    await expect(drawer.getByRole('radio', { name: /Detailed/i })).toBeChecked();
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    // 4. Keyboard-operable Vector <-> Photo split slider (ArrowRight / End / Home update aria-valuenow)
    const splitSlider = page.getByRole('slider', { name: /Vector to photo split/i });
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

    assertNoRuntimeErrors(runtimeErrors, 'Late-2026 controls parity');
  });
});

test.describe('Viral Routes & Keynote Stage Parity', () => {
  test('WCAG 1.4.4 / 1.4.10: 200% text zoom reflow across /commons, /feel/human-heart, /experience, /download and Export modal rem scaling', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await page.setViewportSize({ width: 390, height: 844 });

    for (const route of ['/commons', '/feel/human-heart', '/experience', '/download'] as const) {
      await gotoAndSettle(page, route);
      await assertReflowAt200PercentZoom(page, route);
    }

    await gotoAndSettle(page, '/');
    await page.getByRole('banner').getByRole('button', { name: 'Export', exact: true }).click();
    const exportDialog = page.locator('dialog[open]');
    await expect(exportDialog).toBeVisible({ timeout: 10_000 });

    await assertReflowAt200PercentZoom(page, 'Export modal document');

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

    assertNoRuntimeErrors(runtimeErrors, '200% zoom reflow across viral routes and Export modal');
  });

  test('/stage Keynote Director, Vector X-Ray, and 3D Relief resize resilience pass with 0 runtime errors and 0 critical/serious axe violations', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/stage');

    // Global root live regions exist on /stage and keynote copy is truthful (no impostor URL or fake latency)
    await expect(page.locator('#ft-live-polite')).toHaveCount(1);
    await expect(page.locator('#ft-live-assertive')).toHaveCount(1);
    const initialStageText = await page.locator('body').innerText();
    expect(initialStageText).not.toContain('fingertip.app/experience');
    expect(initialStageText).not.toContain('<0.2 ms');

    // ? opens Touch & keyboard guide across /stage without jargon
    await assertGesturesHelpModal(page);

    const constellationCanvas = page.getByRole('main').locator('canvas').first();
    const scopeCanvas = page.getByRole('region', { name: 'Haptic oscilloscope' }).locator('canvas');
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

    // Phase switch: Dark explore -> Reveal (3D Relief mode)
    const darkExploreRadio = page.getByRole('radio', { name: /Dark explore/i });
    const revealRadio = page.getByRole('radio', { name: /Reveal/i });
    await darkExploreRadio.click();
    await expect(darkExploreRadio).toBeChecked();
    await revealRadio.click();
    await expect(revealRadio).toBeChecked();

    // ThreeReliefCanvas <canvas> mounts with non-zero bounding box + drawing buffer and survives viewport resize
    const reliefCanvas = page.getByLabel(/3D tactile relief preview/i);
    await expect(reliefCanvas).toBeVisible({ timeout: 15_000 });
    const readReliefMetrics = async () =>
      reliefCanvas.evaluate((el) => {
        const canvas = el as HTMLCanvasElement;
        const rect = canvas.getBoundingClientRect();
        return {
          cssW: rect.width,
          cssH: rect.height,
          bufW: canvas.width,
          bufH: canvas.height,
        };
      });

    await expect
      .poll(async () => {
        const metrics = await readReliefMetrics();
        return metrics.cssW > 50 && metrics.cssH > 50 && metrics.bufW > 0 && metrics.bufH > 0;
      })
      .toBe(true);

    const originalViewport = page.viewportSize() ?? { width: 1440, height: 900 };
    await page.setViewportSize({
      width: Math.max(320, originalViewport.width - 80),
      height: Math.max(600, originalViewport.height - 60),
    });

    await expect
      .poll(async () => {
        const metrics = await readReliefMetrics();
        return metrics.cssW > 50 && metrics.cssH > 50 && metrics.bufW > 0 && metrics.bufH > 0;
      })
      .toBe(true);

    await page.setViewportSize(originalViewport);

    // Heartbeat BPM toggle: 150 BPM
    const bpm150Radio = page.getByRole('radio', { name: /150 BPM/i });
    await bpm150Radio.click();
    await expect(bpm150Radio).toBeChecked();

    // Giant QR overlay toggle: Show QR -> Hide QR (scoped to contentinfo footer to avoid overlay duplicate)
    const stageFooter = page.getByRole('contentinfo');
    const showQrBtn = stageFooter.getByRole('button', { name: /Show QR/i });
    await expect(showQrBtn).toBeVisible();
    await showQrBtn.click();
    await expect(page.getByRole('img', { name: /Audience join QR code/i })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toContain('fingertip.app/experience');

    const hideQrBtn = stageFooter.getByRole('button', { name: /Hide QR/i });
    await expect(hideQrBtn).toBeVisible();
    await hideQrBtn.click();
    await expect(page.getByRole('img', { name: /Audience join QR code/i })).toBeHidden();
    await expect(stageFooter.getByRole('button', { name: /Show QR/i })).toBeVisible();

    assertNoRuntimeErrors(runtimeErrors, '/stage director controls');

    const violations = await analyzeWcag(page);
    expect(
      violations,
      `WCAG 2.2 critical/serious violations on /stage: ${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);
  });

  test('/experience Audience Phone Dark Explore mounts OLED #000000 tactile SVG stage cleanly', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/experience');

    const practiceBtn = page.getByRole('button', { name: /Practice|Test tactile surface/i });
    await expect(practiceBtn).toBeVisible();
    await practiceBtn.click();

    const darkMain = page.getByRole('main').first();
    await expect(darkMain).toBeVisible();
    const darkBg = await darkMain.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(darkBg).toBe('rgb(0, 0, 0)');

    const tactileSvg = page.locator('[data-tactile-depth] svg').first();
    await expect(tactileSvg).toBeVisible({ timeout: 10_000 });

    const svgStage = await page.evaluate(() => {
      const svg = document.querySelector<SVGSVGElement>('[data-tactile-depth] svg');
      const touchSurface = document.querySelector<HTMLElement>('[data-ft-plate-stage="true"]');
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

    assertNoRuntimeErrors(runtimeErrors, '/experience dark explore');
  });
});

test.describe('Blind-Native Navigation & Spatial Conventions', () => {
  test('AppleVis / NFB navigation parity: skip to tactile plate focus, SPA main focus, dynamic document.title, and action-first nav labels', async ({
    page,
  }, testInfo) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const navName = isMobile ? 'Workspace tabs' : 'Primary';

    await gotoAndSettle(page, '/');

    // 1. Initial load never steals focus onto main#main-content
    const mainLandmark = page.locator('main#main-content');
    await expect(page).toHaveTitle('Explore · Fingertip');
    await expect(mainLandmark).not.toBeFocused();

    // 2. Clicking Skip to tactile plate moves focus directly to [data-ft-plate-stage="true"]
    const skipToPlate = page.getByRole('link', { name: 'Skip to tactile plate' });
    await expect(skipToPlate).toBeAttached();
    await expect(page.locator('#tactile-plate')).toBeVisible();
    await skipToPlate.focus();
    await skipToPlate.click();
    await expect(page.locator('[data-ft-plate-stage="true"]')).toBeFocused();

    // 3. Clean h1 -> h2 Rotor landmarks & action-first preset buttons (decorative 01 hidden)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 2, name: 'Tactile plate' })).toBeAttached();
    await expect(page.getByRole('heading', { level: 2, name: 'Ask about this plate' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Regions' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Human heart', exact: true })).toBeVisible();

    // 4. Decorative tab indices (01)-(04) are aria-hidden="true" so nav accessible names start with action word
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

    const visibleNav = page.getByRole('navigation', { name: navName });
    for (const label of ['Explore', 'Lens', 'Maps', 'Commons'] as const) {
      await expect(visibleNav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }

    // 5. SPA route switches focus main#main-content and update document.title across / -> /lens -> /maps -> /commons
    await visibleNav.getByRole('link', { name: 'Lens', exact: true }).click();
    await expect(page).toHaveURL(/\/lens$/);
    await expect(page).toHaveTitle('Lens · Fingertip');
    await expect(mainLandmark).toBeFocused();

    await visibleNav.getByRole('link', { name: 'Maps', exact: true }).click();
    await expect(page).toHaveURL(/\/maps$/);
    await expect(page).toHaveTitle('Maps · Fingertip');
    await expect(mainLandmark).toBeFocused();

    await visibleNav.getByRole('link', { name: 'Commons', exact: true }).click();
    await expect(page).toHaveURL(/\/commons$/);
    await expect(page).toHaveTitle('Commons · Fingertip');
    await expect(mainLandmark).toBeFocused();
    await expect(page.getByRole('link', { name: 'Skip to tactile plate' })).toHaveCount(0);

    assertNoRuntimeErrors(runtimeErrors, 'AppleVis / NFB navigation parity');
  });

  test('Desmos/MAIDR canvas keyboard stepper and VoiceVista sensory bar (Overview, Tour, Around me)', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

    await gotoAndSettle(page, '/');

    // 1. Focus [data-ft-plate-stage="true"] and step through perceptual regions via ArrowRight
    const plateStage = page.locator('[data-ft-plate-stage="true"]').first();
    await expect(plateStage).toBeVisible();
    await plateStage.focus();
    await page.keyboard.press('ArrowRight');

    const expandedRegionBtn = page.getByRole('complementary').getByRole('button', { expanded: true });
    await expect(expandedRegionBtn).toHaveCount(1);
    const firstRegionLabel = (await expandedRegionBtn.first().textContent())?.trim() ?? '';
    expect(firstRegionLabel.length).toBeGreaterThan(0);

    await page.keyboard.press('ArrowRight');
    await expect(expandedRegionBtn).toHaveCount(1);
    await expect(expandedRegionBtn.first()).not.toHaveText(firstRegionLabel);

    // 2. VoiceVista sensory controls: Tour toggle (aria-pressed), Overview, and Around me update spoken output cleanly
    const main = page.getByRole('main');
    const overviewBtn = main.getByRole('button', { name: /^Overview$/i });
    const tourBtn = main.getByRole('button', { name: /^Tour$/i });
    const aroundMeBtn = main.getByRole('button', { name: /^Around me$/i });
    const narrationStrip = page.locator('[data-ft-narration-strip="true"]');

    await expect(overviewBtn).toBeVisible();
    await expect(tourBtn).toBeVisible();
    await expect(aroundMeBtn).toBeVisible();

    await expect(tourBtn).toHaveAttribute('aria-pressed', 'false');
    await tourBtn.click();
    await expect(tourBtn).toHaveAttribute('aria-pressed', 'true');
    await tourBtn.click();
    await expect(tourBtn).toHaveAttribute('aria-pressed', 'false');

    await overviewBtn.click();
    await expect(narrationStrip).toContainText(/Human heart/i);
    await expect(narrationStrip).toContainText(/\b\d+\s+regions?\b/i);
    const overviewText = (await narrationStrip.innerText()).trim();
    expect(overviewText).not.toMatch(/\bo clock\b/i);
    expect(overviewText).not.toMatch(/Aorta\. \d{1,2} o'clock\. Aorta\b/i);

    await aroundMeBtn.click();
    await expect(narrationStrip).toContainText(/\b(?:1[0-2]|[1-9])\s+o'clock:/);
    const aroundMeText = (await narrationStrip.innerText()).trim();
    expect(aroundMeText.length).toBeGreaterThan(0);
    expect(aroundMeText).not.toMatch(/\bo clock\b/i);
    expect(aroundMeText).not.toMatch(/Aorta\. \d{1,2} o'clock\. Aorta\b/i);

    // When muted (AT fallback path), #ft-live-polite receives clean clock-bearing text if ariaNotify is absent
    const hasAriaNotify = await page.evaluate(
      () => typeof (document as unknown as { ariaNotify?: unknown }).ariaNotify === 'function'
    );
    if (!hasAriaNotify) {
      await page.getByRole('button', { name: 'Mute voice' }).click();
      await aroundMeBtn.click();
      const livePolite = page.locator('#ft-live-polite');
      await expect(livePolite).toContainText(/\b(?:1[0-2]|[1-9])\s+o'clock:/);
      const politeText = (await livePolite.textContent()) ?? '';
      expect(politeText).not.toMatch(/\bo clock\b/i);
      await page.getByRole('button', { name: 'Unmute voice' }).click();
    }

    assertNoRuntimeErrors(runtimeErrors, 'canvas keyboard stepper & sensory bar');
  });

  test('Touch and keyboard guide modal opens via ?, passes WCAG 2.2 axe, and closes via Escape', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

    await gotoAndSettle(page, '/');
    await assertGesturesHelpModal(page, { runAxe: true });

    assertNoRuntimeErrors(runtimeErrors, 'GesturesHelpModal');
  });
});
