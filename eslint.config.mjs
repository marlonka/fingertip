import js from '@eslint/js';
import globals from 'globals';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import security from 'eslint-plugin-security';
import tseslint from 'typescript-eslint';

const BANNED_PACKAGES = [
  'express',
  'fastify',
  'better-sqlite3',
  '@libsql/client',
  'openai',
  '@tavily/core',
  'isomorphic-dompurify',
  'jsdom',
  'linkedom',
  'happy-dom',
  'fast-xml-parser',
  '@hono/node-ws',
  'axios',
  'dotenv',
  'react-router',
  'react-router-dom',
  'framer-motion',
  'gsap',
  'lucide-react',
  'tone',
  '@ffmpeg/ffmpeg',
];

const BANNED_PATTERNS = ['@radix-ui/*', '@mui/*', '@turf/*'];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.tsbuild/**',
      '**/coverage/**',
      'apps/web/android/**',
      'apps/web/ios/**',
      'apps/web/public/worklets/**',
      'tools/**',
      'docs/**',
      'research/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      security,
    },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      // Aikido SAST hardening — security rules elevated to error
      'security/detect-bidi-characters': 'error',
      'security/detect-buffer-noassert': 'error',
      'security/detect-child-process': 'error',
      'security/detect-disable-mustache-escape': 'error',
      'security/detect-eval-with-expression': 'error',
      'security/detect-invisible-characters': 'error',
      'security/detect-new-buffer': 'error',
      'security/detect-no-csrf-before-method-override': 'error',
      'security/detect-non-literal-fs-filename': 'error',
      'security/detect-non-literal-regexp': 'error',
      'security/detect-non-literal-require': 'error',
      'security/detect-possible-timing-attacks': 'error',
      'security/detect-pseudoRandomBytes': 'error',
      'security/detect-unsafe-regex': 'error',

      // Ban eval / new Function / raw HTML injection / banned packages
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-properties': [
        'error',
        {
          property: 'innerHTML',
          message: 'Never use .innerHTML; use DOMParser("image/svg+xml") allowlist cloning or safe DOM APIs.',
        },
        {
          property: 'outerHTML',
          message: 'Never use .outerHTML; use safe DOM APIs.',
        },
        {
          property: 'insertAdjacentHTML',
          message: 'Never use insertAdjacentHTML; use safe DOM APIs.',
        },
        {
          object: 'document',
          property: 'write',
          message: 'Never use document.write.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message: 'Never use dangerouslySetInnerHTML; mount sanitized SVGs via DOMParser("image/svg+xml").',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: BANNED_PACKAGES.map((name) => ({
            name,
            message: `Package "${name}" is banned by Fingertip ARCHITECTURE-AND-PACKAGES.md.`,
          })),
          patterns: BANNED_PATTERNS.map((group) => ({
            group: [group],
            message: `Package group "${group}" is banned by Fingertip ARCHITECTURE-AND-PACKAGES.md.`,
          })),
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'inline-type-imports',
        },
      ],
    },
  },
  // Server & shared strict Node security posture
  {
    files: ['apps/server/**/*.ts', 'packages/shared/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'security/detect-object-injection': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...BANNED_PACKAGES.map((name) => ({
              name,
              message: `Package "${name}" is banned by Fingertip ARCHITECTURE-AND-PACKAGES.md.`,
            })),
            {
              name: 'child_process',
              message: 'child_process is prohibited inside runtime server/shared code.',
            },
            {
              name: 'node:child_process',
              message: 'node:child_process is prohibited inside runtime server/shared code.',
            },
          ],
          patterns: BANNED_PATTERNS.map((group) => ({
            group: [group],
            message: `Package group "${group}" is banned by Fingertip ARCHITECTURE-AND-PACKAGES.md.`,
          })),
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Use node:crypto (randomUUID / randomBytes / randomInt) instead of Math.random() on server/shared.',
        },
        {
          property: 'innerHTML',
          message: 'Never use .innerHTML.',
        },
        {
          property: 'outerHTML',
          message: 'Never use .outerHTML.',
        },
      ],
    },
  },
  // Web app React 19 + blind-first WCAG JSX rules
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: {
      'jsx-a11y': jsxA11y,
      'react-hooks': reactHooks,
    },
    languageOptions: {
      globals: {
        ...globals.browser,
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    rules: {
      ...jsxA11y.configs.recommended.rules,
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...BANNED_PACKAGES.map((name) => ({
              name,
              message: `Package "${name}" is banned by Fingertip ARCHITECTURE-AND-PACKAGES.md.`,
            })),
            {
              name: 'child_process',
              message: 'Node child_process is forbidden in web client.',
            },
            {
              name: 'node:child_process',
              message: 'Node child_process is forbidden in web client.',
            },
          ],
          patterns: BANNED_PATTERNS.map((group) => ({
            group: [group],
            message: `Package group "${group}" is banned by Fingertip ARCHITECTURE-AND-PACKAGES.md.`,
          })),
        },
      ],
    },
  },
  // Scripts & tests Node globals
  {
    files: ['scripts/**/*.ts', 'tests/**/*.ts', '**/__tests__/**/*.ts', '*.config.{ts,mjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  }
);
