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

const WORKSPACE_CHROME_ROUTES = new Set<string>(['/', '/lens', '/maps', '/commons']);
const OFFLINE_TEST_VOICE_ENDPOINTS = new Set<string>(['/api/voice/token', '/api/voice/speak']);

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

interface RuntimeErrorTracker {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: string[];
}

function isExpectedOfflineVoiceStatus(urlString: string, statusOrMessage: number | string): boolean {
  const isExpectedCode =
    typeof statusOrMessage === 'number'
      ? statusOrMessage === 503 || statusOrMessage === 429
      : statusOrMessage.includes('503') || statusOrMessage.includes('429');
  if (!isExpectedCode || !urlString) {
    return false;
  }
  try {
    return OFFLINE_TEST_VOICE_ENDPOINTS.has(new URL(urlString).pathname);
  } catch {
    return false;
  }
}

function attachRuntimeErrorListeners(page: Page): RuntimeErrorTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const locUrl = msg.location().url ?? '';
      // In NODE_ENV=test, GRADIUM_API_KEY is intentionally unset so live voice endpoints return 503
      // (or 429 once the 20/min localhost rate limit engages across sequential E2E tests) before
      // GradiumClient degrades cleanly to Web Speech fallback.
      if (isExpectedOfflineVoiceStatus(locUrl, text)) {
        return;
      }
      consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !isExpectedOfflineVoiceStatus(res.url(), res.status())) {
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

async function openMenuDrawer(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true }).click();
  const menuDialog = page.locator('dialog[open]');
  await expect(menuDialog).toBeVisible({ timeout: 10_000 });
  await expect(menuDialog.getByRole('heading', { name: 'Menu', exact: true })).toBeVisible();
  return menuDialog;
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
    }) => {
      const runtimeErrors = attachRuntimeErrorListeners(page);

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

      // 3. Slim 44px top header & zero bottom 4-tab dock / zero visible alt-text strip on AppShell workspaces
      if (WORKSPACE_CHROME_ROUTES.has(route)) {
        const banner = page.getByRole('banner');
        const homeLink = banner.getByRole('link', { name: 'Fingertip home' });
        const menuBtn = banner.getByRole('button', { name: 'Menu', exact: true });
        await expect.soft(homeLink).toBeVisible();
        await expect.soft(menuBtn).toBeVisible();
        await expect.soft(homeLink.locator('svg')).toHaveCount(1);

        const chromeMetrics = await page.evaluate(() => {
          const header = document.querySelector('header');
          const menuEl = header?.querySelector('button');
          const headerRect = header?.getBoundingClientRect() ?? null;
          const menuRect = menuEl?.getBoundingClientRect() ?? null;
          return {
            headerHeight: headerRect?.height ?? 0,
            menuWidth: menuRect?.width ?? 0,
            menuHeight: menuRect?.height ?? 0,
          };
        });
        expect.soft(chromeMetrics.headerHeight, `slim header height on ${route}`).toBeGreaterThanOrEqual(44);
        expect.soft(chromeMetrics.headerHeight, `slim header max height on ${route}`).toBeLessThanOrEqual(52);
        expect.soft(chromeMetrics.menuHeight, `Menu touch height on ${route}`).toBeGreaterThanOrEqual(44);
        expect.soft(chromeMetrics.menuWidth, `Menu touch width on ${route}`).toBeGreaterThanOrEqual(48);

        await expect.soft(page.getByRole('navigation', { name: 'Workspace tabs' })).toHaveCount(0);
        await expect.soft(page.locator('[data-ft-narration-strip="true"]')).toHaveCount(0);
      }

      // 4. Voice-first hands-free blind canvas invariants on /: >88% pure SVG stage, zero bottom speech button, 4px live hairline
      if (route === '/') {
        await expect.soft(page.locator('[data-voice-agent-bar="true"]')).toHaveCount(0);
        const voiceIndicator = page.locator('[data-voice-agent-indicator="true"]');
        await expect.soft(voiceIndicator).toBeVisible();

        const stageAudit = await page.evaluate(() => {
          const stage = document.querySelector<HTMLElement>('[data-ft-plate-stage="true"]');
          const indicator = document.querySelector<HTMLElement>('[data-voice-agent-indicator="true"]');
          const stageRect = stage?.getBoundingClientRect() ?? null;
          const indicatorRect = indicator?.getBoundingClientRect() ?? null;
          return {
            viewportHeight: window.innerHeight,
            stageHeight: stageRect?.height ?? 0,
            stageRatio: stageRect ? stageRect.height / Math.max(1, window.innerHeight) : 0,
            indicatorHeight: indicatorRect?.height ?? 0,
          };
        });

        expect
          .soft(
            stageAudit.stageRatio,
            `tactile SVG stage must occupy >88% of viewport height on / (got ${(stageAudit.stageRatio * 100).toFixed(1)}%)`
          )
          .toBeGreaterThan(0.88);
        expect.soft(stageAudit.indicatorHeight, 'Always-on voice hairline height on /').toBeLessThanOrEqual(8);

        // Zero removed toolbar/prompt clutter visible on /
        await expect.soft(page.getByRole('radiogroup', { name: /Tactile depth layer/i })).toHaveCount(0);
        await expect.soft(page.getByRole('slider', { name: /Vector to photo split/i })).toHaveCount(0);
        await expect.soft(page.getByRole('button', { name: 'Region list' })).toHaveCount(0);
        expect.soft(domAudit.visibleText).not.toMatch(/\b01\s*Frame\b/i);
        expect.soft(domAudit.visibleText).not.toMatch(/Describe a diagram/i);
        expect.soft(domAudit.visibleText).not.toMatch(/Tap or hold to speak/i);
        expect.soft(domAudit.visibleText).not.toMatch(/1\.0x/);
      }

      // 5. WCAG 2.2 AA automated gate on default f13-signature theme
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

test.describe('F13 Signature Light Lock, Menu Drawer & Voice Settings Parity', () => {
  test('F13 Signature light theme stays locked under OS dark mode; Menu and Voice settings pass WCAG 2.2 and persist Speech Rate & Verbosity across reload', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

    // Locked F13 Signature Contrast light paper even when OS prefers dark mode + fresh localStorage
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

    await gotoAndSettle(page, '/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'f13-signature');
    const lightLock = await page.evaluate(() => ({
      colorScheme: window.getComputedStyle(document.documentElement).colorScheme,
      bodyBg: window.getComputedStyle(document.body).backgroundColor,
    }));
    expect(lightLock.colorScheme).toBe('light');
    expect(lightLock.bodyBg).toBe('rgb(255, 255, 255)');

    // Open Menu drawer: audit WCAG, verify typed prompt fallback & all secondary routes live inside Menu
    const menuDialog = await openMenuDrawer(page);
    const menuViolations = await analyzeWcag(page);
    expect(
      menuViolations,
      `WCAG violations in open Menu drawer: ${JSON.stringify(menuViolations, null, 2)}`
    ).toEqual([]);

    const typedPromptInput = menuDialog.getByLabel('Type what to feel');
    const drawBtn = menuDialog.getByRole('button', { name: 'Draw', exact: true });
    await expect(typedPromptInput).toBeVisible();
    await expect(drawBtn).toBeDisabled();
    await typedPromptInput.fill('butterfly');
    await expect(drawBtn).toBeEnabled();
    await typedPromptInput.fill('');
    await expect(drawBtn).toBeDisabled();

    const workspacesNav = menuDialog.getByRole('navigation', { name: 'Workspaces' });
    for (const [label, href] of [
      ['Tactile canvas', '/'],
      ['Camera lens', '/lens'],
      ['Pre-walk maps', '/maps'],
      ['Plates library', '/commons'],
      ['Keynote stage', '/stage'],
      ['Postcard specimen', '/feel/human-heart'],
      ['Android APK', '/download'],
    ] as const) {
      await expect(workspacesNav.getByRole('link', { name: label, exact: true })).toHaveAttribute(
        'href',
        href
      );
    }

    // Always-on hands-free microphone is enabled by default and cleanly toggleable inside Menu
    const alwaysOnMicBtn = menuDialog.getByRole('button', {
      name: 'Always-on microphone: On',
      exact: true,
    });
    await expect(alwaysOnMicBtn).toBeVisible();
    await expect(alwaysOnMicBtn).toHaveAttribute('aria-pressed', 'true');

    // Open Voice settings from Menu -> no dark theme radios or screen curtain toggle, passes WCAG
    await menuDialog.getByRole('button', { name: 'Voice settings', exact: true }).click();
    const voiceDialog = page.locator('dialog[open]');
    await expect(voiceDialog).toBeVisible({ timeout: 10_000 });
    await expect(voiceDialog.getByRole('heading', { name: 'Voice settings' })).toBeVisible();
    await expect(voiceDialog.locator('[id^="ft-theme-"]')).toHaveCount(0);
    await expect(voiceDialog.getByRole('button', { name: /screen curtain/i })).toHaveCount(0);

    const drawerViolations = await analyzeWcag(page);
    expect(
      drawerViolations,
      `WCAG violations in open Voice settings drawer: ${JSON.stringify(drawerViolations, null, 2)}`
    ).toEqual([]);

    // Update Speech Rate (0.8x-2.5x) & Spoken detail (Concise -> Detailed)
    const speechRateSlider = voiceDialog.getByRole('slider', { name: /Speech rate/i });
    await expect(speechRateSlider).toHaveAttribute('min', '0.8');
    await expect(speechRateSlider).toHaveAttribute('max', '2.5');
    await speechRateSlider.fill('1.8');
    await expect(speechRateSlider).toHaveValue('1.8');

    const conciseRadio = voiceDialog.getByRole('radio', { name: /Concise/i });
    const detailedRadio = voiceDialog.getByRole('radio', { name: /Detailed/i });
    await expect(conciseRadio).toBeChecked();
    await voiceDialog.getByText('Detailed', { exact: true }).click();
    await expect(detailedRadio).toBeChecked();

    await voiceDialog.getByRole('button', { name: 'Close' }).click();
    await expect(voiceDialog).toBeHidden();

    assertNoRuntimeErrors(runtimeErrors, 'F13 Signature light lock & Menu/Voice settings');
  });

  test('Speech Rate & Spoken detail persist across full page reload, and forced-colors + reduced-motion pass WCAG 2.2', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/');

    const menuDialog = await openMenuDrawer(page);
    await menuDialog.getByRole('button', { name: 'Voice settings', exact: true }).click();
    const voiceDialog = page.locator('dialog[open]');
    await expect(voiceDialog).toBeVisible({ timeout: 10_000 });

    await voiceDialog.getByRole('slider', { name: /Speech rate/i }).fill('1.8');
    await voiceDialog.getByText('Detailed', { exact: true }).click();
    await voiceDialog.getByRole('button', { name: 'Close' }).click();
    await expect(voiceDialog).toBeHidden();

    await gotoAndSettle(page, '/');
    const menuAfter = await openMenuDrawer(page);
    await menuAfter.getByRole('button', { name: 'Voice settings', exact: true }).click();
    const voiceAfter = page.locator('dialog[open]');
    await expect(voiceAfter).toBeVisible({ timeout: 10_000 });
    await expect(voiceAfter.getByRole('slider', { name: /Speech rate/i })).toHaveValue('1.8');
    await expect(voiceAfter.getByRole('radio', { name: /Detailed/i })).toBeChecked();
    await voiceAfter.getByRole('button', { name: 'Close' }).click();
    await expect(voiceAfter).toBeHidden();

    await page.emulateMedia({
      colorScheme: 'light',
      forcedColors: 'active',
      reducedMotion: 'reduce',
    });
    await gotoAndSettle(page, '/');

    assertNoRuntimeErrors(runtimeErrors, 'reload persistence & forced-colors + reduced-motion');
    const forcedColorsViolations = await analyzeWcag(page);
    expect(
      forcedColorsViolations,
      `WCAG violations under forced-colors + reduced-motion: ${JSON.stringify(forcedColorsViolations, null, 2)}`
    ).toEqual([]);
  });
});

test.describe('Interactive Tactile SVG, Menu Export & Register B Specimen', () => {
  test('sanitized minimalist SVG mounts cleanly on / with zero XSS or text clutter, and Menu -> Export compiles DIN 32976 Braille SVG', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await gotoAndSettle(page, '/');

    // 1. Verify sanitized minimalist tactile silhouette renders inside TactileSvgCanvas with zero XSS/unsafe constructs
    const svgCheck = await page.evaluate(() => {
      const svg = document.querySelector<SVGSVGElement>('[data-tactile-depth] svg');
      if (!svg) {
        return {
          mounted: false,
          shapeCount: 0,
          textCount: 0,
          forbiddenTags: 0,
          unsafeAttrs: [] as string[],
        };
      }
      const rect = svg.getBoundingClientRect();
      const shapeCount = svg.querySelectorAll(
        'path, circle, ellipse, rect, line, polyline, polygon'
      ).length;
      const textCount = svg.querySelectorAll('text, tspan').length;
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
        textCount,
        forbiddenTags,
        unsafeAttrs,
      };
    });

    expect(svgCheck.mounted).toBe(true);
    expect(svgCheck.shapeCount).toBeGreaterThan(0);
    expect(svgCheck.textCount).toBe(0);
    expect(svgCheck.forbiddenTags).toBe(0);
    expect(svgCheck.unsafeAttrs).toEqual([]);

    // 2. Open Export modal from Menu drawer and compile DIN 32976 Braille SVG
    const menuDialog = await openMenuDrawer(page);
    await menuDialog.getByRole('button', { name: 'Export DIN 32976 / STL', exact: true }).click();
    const exportDialog = page.locator('dialog[open]');
    await expect(exportDialog).toBeVisible({ timeout: 10_000 });
    await expect(exportDialog.getByRole('heading', { name: 'Export and share' })).toBeVisible();

    await exportDialog.getByRole('button', { name: 'Download Braille SVG' }).click();
    const statusText = await exportDialog.getByRole('status').first().textContent();
    expect(statusText ?? '').toContain('Braille dots');
    await expect(exportDialog.locator('svg script, svg foreignObject')).toHaveCount(0);

    await exportDialog.getByRole('button', { name: 'Close' }).click();
    await expect(exportDialog).toBeHidden();

    assertNoRuntimeErrors(runtimeErrors, 'interactive SVG & Menu Export');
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

test.describe('WCAG 1.4.4 / 1.4.10 Reflow, Viral Routes & Keynote Stage Parity', () => {
  test('WCAG 1.4.4 / 1.4.10: 200% text zoom zero-overflow reflow on 390x844 across /, /commons, /feel/human-heart, /experience, /download and Export modal', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);
    await page.setViewportSize({ width: 390, height: 844 });

    // 1. Voice-first / rem body floor >= 14px, 200% zoom >= 28px, zero horizontal overflow, Voice Bar stays on-screen
    await gotoAndSettle(page, '/');
    const defaultFontPx = await page.evaluate(() =>
      Number.parseFloat(window.getComputedStyle(document.body).fontSize)
    );
    expect(defaultFontPx).toBeGreaterThanOrEqual(14);

    await assertReflowAt200PercentZoom(page, '/ (f13-signature)', { minBodyFontPx: 28 });

    const voiceIndicator = page.locator('[data-voice-agent-indicator="true"]');
    const indicatorMetrics = await voiceIndicator.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        x: rect.x,
        right: rect.x + rect.width,
        height: rect.height,
      };
    });
    expect(indicatorMetrics.x).toBeGreaterThanOrEqual(0);
    expect(indicatorMetrics.right, 'Voice hairline clipped off-viewport at 200% zoom').toBeLessThanOrEqual(391);
    expect(indicatorMetrics.height).toBeLessThanOrEqual(8);

    // 2. Viral & utility routes reflow cleanly at 200% zoom
    for (const route of ['/commons', '/feel/human-heart', '/experience', '/download'] as const) {
      await gotoAndSettle(page, route);
      await assertReflowAt200PercentZoom(page, route);
    }

    // 3. Export modal opened from Menu scales rem controls cleanly at 200% zoom with 0 WCAG violations
    await gotoAndSettle(page, '/');
    const menuDialog = await openMenuDrawer(page);
    await menuDialog.getByRole('button', { name: 'Export DIN 32976 / STL', exact: true }).click();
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

    assertNoRuntimeErrors(runtimeErrors, '200% zoom reflow across routes and Export modal');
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
  test('AppleVis / NFB navigation parity: skip to tactile plate focus, Menu drawer route switching, SPA main focus, and dynamic document.title', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

    await gotoAndSettle(page, '/');

    // 1. Initial load never steals focus onto main#main-content
    const mainLandmark = page.locator('main#main-content');
    await expect(page).toHaveTitle('Explore · Fingertip');
    await expect(mainLandmark).not.toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

    // 2. Clicking Skip to tactile plate moves focus directly to [data-ft-plate-stage="true"]
    const skipToPlate = page.getByRole('link', { name: 'Skip to tactile plate' });
    await expect(skipToPlate).toBeAttached();
    await expect(page.locator('#tactile-plate')).toBeVisible();
    await skipToPlate.focus();
    await skipToPlate.click();
    await expect(page.locator('[data-ft-plate-stage="true"]')).toBeFocused();

    // 3. SPA route switches via Menu drawer focus main#main-content and update document.title across / -> /lens -> /maps -> /commons
    const navigateViaMenu = async (label: string, expectedUrl: RegExp, expectedTitle: string) => {
      const menuDialog = await openMenuDrawer(page);
      await menuDialog
        .getByRole('navigation', { name: 'Workspaces' })
        .getByRole('link', { name: label, exact: true })
        .click();
      await expect(page).toHaveURL(expectedUrl);
      await expect(page).toHaveTitle(expectedTitle);
      await expect(mainLandmark).toBeFocused();
    };

    await navigateViaMenu('Camera lens', /\/lens$/, 'Lens · Fingertip');
    await navigateViaMenu('Pre-walk maps', /\/maps$/, 'Maps · Fingertip');
    await navigateViaMenu('Plates library', /\/commons$/, 'Commons · Fingertip');
    await expect(page.getByRole('link', { name: 'Skip to tactile plate' })).toHaveCount(0);

    assertNoRuntimeErrors(runtimeErrors, 'AppleVis / NFB navigation parity');
  });

  test('Desmos/MAIDR canvas keyboard stepper and VoiceVista shortcuts (O Overview, W Around me) announce cleanly via AT live region', async ({
    page,
  }) => {
    const runtimeErrors = attachRuntimeErrorListeners(page);

    await gotoAndSettle(page, '/');

    // Mute voice via Menu drawer so AT live-region fallback path runs deterministically when ariaNotify is absent
    const menuDialog = await openMenuDrawer(page);
    await menuDialog.getByRole('button', { name: 'Mute voice', exact: true }).click();
    await expect(menuDialog.getByRole('button', { name: 'Unmute voice', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await menuDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(menuDialog).toBeHidden();

    // 1. Focus [data-ft-plate-stage="true"] and step perceptual regions with ArrowRight
    const plateStage = page.locator('[data-ft-plate-stage="true"]').first();
    await expect(plateStage).toBeVisible();
    await plateStage.focus();
    await expect(plateStage).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-tactile-depth] svg [data-ft-active="true"]').first()).toBeAttached();

    // 2. Keyboard shortcuts O (Overview) and W (Around me) announce cleanly via #ft-live-polite
    const hasAriaNotify = await page.evaluate(
      () => typeof (document as unknown as { ariaNotify?: unknown }).ariaNotify === 'function'
    );
    const livePolite = page.locator('#ft-live-polite');

    await page.keyboard.press('o');
    if (!hasAriaNotify) {
      await expect(livePolite).toContainText(/Human heart/i);
      await expect(livePolite).toContainText(/\b\d+\s+regions?\b/i);
      const overviewText = (await livePolite.textContent()) ?? '';
      expect(overviewText).not.toMatch(/\bo clock\b/i);
    }

    await page.keyboard.press('w');
    if (!hasAriaNotify) {
      await expect(livePolite).toContainText(/\b(?:1[0-2]|[1-9])\s+o'clock:/);
      const aroundMeText = (await livePolite.textContent()) ?? '';
      expect(aroundMeText).not.toMatch(/\bo clock\b/i);
    }

    assertNoRuntimeErrors(runtimeErrors, 'canvas keyboard stepper & shortcuts');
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
