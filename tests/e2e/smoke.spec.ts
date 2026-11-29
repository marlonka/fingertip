import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB_DIST_ASSETS = resolve(REPO_ROOT, 'apps', 'web', 'dist', 'assets');
const SAFE_JS_ASSET_RE = /^[A-Za-z0-9._-]+\.js$/;
const FORBIDDEN_CLIENT_SECRETS = [
  'ESPRESSO_API_KEY',
  'GEMINI_API_KEY',
  'GRADIUM_API_KEY',
  'TAVILY_API_KEY',
  'STAGE_HOST_SECRET',
] as const;

test('menu-free English tactile workspace renders cleanly on / with sanitized SVG', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-ft-plate-stage="true"]').waitFor({ state: 'visible', timeout: 15_000 });

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'f13-signature');
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0);

  const svgCheck = await page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>('[data-tactile-depth] svg');
    if (!svg) return { mounted: false, forbidden: 1 };
    const rect = svg.getBoundingClientRect();
    const forbidden = svg.querySelectorAll('script, foreignObject, iframe, style, animate').length;
    return { mounted: rect.width > 100 && rect.height > 100, forbidden };
  });

  expect(svgCheck).toEqual({ mounted: true, forbidden: 0 });
  expect(pageErrors).toEqual([]);
});

test('built client JS bundles contain zero server secret identifiers', () => {
  const assetsPrefix = WEB_DIST_ASSETS.endsWith(sep) ? WEB_DIST_ASSETS : `${WEB_DIST_ASSETS}${sep}`;
  const files = readdirSync(WEB_DIST_ASSETS).filter((name) => SAFE_JS_ASSET_RE.test(name));
  expect(files.length).toBeGreaterThan(0);

  const leaks: string[] = [];
  for (const fileName of files) {
    const fullPath = resolve(WEB_DIST_ASSETS, fileName);
    expect(fullPath.startsWith(assetsPrefix)).toBe(true);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated filename in dist/assets.
    const content = readFileSync(fullPath, 'utf8');
    for (const secretName of FORBIDDEN_CLIENT_SECRETS) {
      if (content.includes(secretName)) {
        leaks.push(`${fileName}:${secretName}`);
      }
    }
  }
  expect(leaks).toEqual([]);
});
