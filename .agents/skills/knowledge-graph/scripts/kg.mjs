#!/usr/bin/env node
/* global console, process */
/**
 * Dynamic Code Knowledge Graph Engine (Blitzy-inspired, zero extra dependencies).
 *
 * Extracts a deterministic two-layer architectural graph from TypeScript/JavaScript
 * monorepos using the installed TypeScript Compiler API (`typescript`) plus
 * cross-boundary runtime detectors (HTTP routes, WebSockets, env vars, partners,
 * SQLite tables, static assets, test links) and validates curated contracts.
 *
 * Commands:
 *   build   [--out <dir>] [--root <dir>]                Rebuild graph.json + MAP.md
 *   check   [--ephemeral] [--strict] [--json] [--root]  Run all architectural & bug diagnostics
 *   impact  <target> [--depth <n>] [--json] [--root]    Blast radius + risk tier + targeted tests
 *   trace   <from> [to] [--json] [--root]               Multi-hop path or 1-hop neighborhood
 *   query   <topic|text> [--json] [--root]              Query routes/ws/env/partners/tables/hubs/orphans/symbols
 *   diff    [--json] [--root]                           Structural diff vs committed graph.json
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const GRAPH_SCHEMA_VERSION = '1.0.0';
const DEFAULT_OUT_REL = 'docs/knowledge-graph';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.tsbuild',
  'coverage',
  '.cache',
  '.vite',
  '.turbo',
  'playwright-report',
  'test-results',
  'android',
  'ios',
  '__pycache__',
  '.venv',
  'venv',
]);

const SCAN_ROOTS = ['packages', 'apps', 'scripts', 'tests'];

const BANNED_PACKAGES = new Set([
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
]);

const BANNED_PREFIXES = ['@radix-ui/', '@mui/', '@turf/'];

const ALLOWED_CLIENT_ENV = new Set([
  'VITE_API_BASE_URL',
  'MODE',
  'DEV',
  'PROD',
  'BASE_URL',
  'SSR',
]);

const SERVER_SECRET_ENV_NAMES = new Set([
  'ESPRESSO_API_KEY',
  'GEMINI_API_KEY',
  'GRADIUM_API_KEY',
  'TAVILY_API_KEY',
  'STAGE_HOST_SECRET',
  'JUDGE_PASSCODE',
  'AIKIDO_TOKEN',
]);

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'all']);

// ---------------------------------------------------------------------------
// Path & FS helpers (strictly confined to repoRoot)
// ---------------------------------------------------------------------------

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function assertInsideRoot(repoRoot, targetPath) {
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Refusing path outside repository root: ${targetPath}`);
  }
  return resolvedTarget;
}

function safeExists(filePath) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- repo discovery & root-confined reads only
  return fs.existsSync(filePath);
}

function safeReadUtf8(filePath) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caller confines path to repoRoot via assertInsideRoot
  return fs.readFileSync(filePath, 'utf8');
}

function safeReadDir(dirPath) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caller walks directories confined to repoRoot
  return fs.readdirSync(dirPath, { withFileTypes: true });
}

function safeMkdir(dirPath) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caller confines outDir via assertInsideRoot
  fs.mkdirSync(dirPath, { recursive: true });
}

function safeWriteUtf8(filePath, content) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caller confines output path via assertInsideRoot
  fs.writeFileSync(filePath, content, 'utf8');
}

function findRepoRoot(explicitRoot) {
  if (explicitRoot) {
    return path.resolve(explicitRoot);
  }
  let dir = process.cwd();
  for (let i = 0; i < 12; i += 1) {
    if (safeExists(path.join(dir, 'package.json')) && safeExists(path.join(dir, '.git'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Fallback relative to script location (.agents/skills/knowledge-graph/scripts -> repo root)
  const fromScript = path.resolve(SCRIPT_DIR, '../../../..');
  if (safeExists(path.join(fromScript, 'package.json'))) {
    return fromScript;
  }
  return process.cwd();
}

function loadTypeScript(repoRoot) {
  const candidates = [
    path.join(repoRoot, 'package.json'),
    path.resolve(SCRIPT_DIR, '../../../../package.json'),
    import.meta.url,
  ];
  for (const anchor of candidates) {
    try {
      const anchorPath = anchor.startsWith('file://') ? anchor : anchor;
      if (!anchorPath.startsWith('file://') && !safeExists(anchorPath)) continue;
      const req = createRequire(anchorPath);
      const ts = req('typescript');
      if (ts && typeof ts.createSourceFile === 'function') {
        return ts;
      }
    } catch {
      // Try next anchor
    }
  }
  throw new Error(
    'Could not load the `typescript` package. Run `npm install` in the repository root first.'
  );
}

function shortSha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

function readJsonIfExists(filePath) {
  if (!safeExists(filePath)) return null;
  const raw = safeReadUtf8(filePath);
  return JSON.parse(raw);
}

function walkFiles(baseDir, repoRoot, filterFn, acc = []) {
  if (!safeExists(baseDir)) return acc;
  const entries = safeReadDir(baseDir);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(baseDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, repoRoot, filterFn, acc);
    } else if (entry.isFile()) {
      const rel = toPosix(path.relative(repoRoot, full));
      if (filterFn(rel, full)) {
        acc.push(rel);
      }
    }
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Workspace & Layer Classification
// ---------------------------------------------------------------------------

function discoverWorkspaces(repoRoot) {
  const workspaces = new Map(); // packageName -> { dirRel, entryRel }
  const rootPkg = readJsonIfExists(path.join(repoRoot, 'package.json'));
  const patterns = Array.isArray(rootPkg?.workspaces) ? rootPkg.workspaces : [];

  const candidateDirs = new Set();
  for (const ws of patterns) {
    if (typeof ws !== 'string') continue;
    if (ws.includes('*')) {
      const base = ws.split('*')[0].replace(/\/$/, '');
      const fullBase = path.join(repoRoot, base);
      if (safeExists(fullBase)) {
        for (const entry of safeReadDir(fullBase)) {
          if (entry.isDirectory()) {
            candidateDirs.add(toPosix(path.join(base, entry.name)));
          }
        }
      }
    } else {
      candidateDirs.add(toPosix(ws));
    }
  }

  // Fallback defaults if package.json lacks workspaces
  for (const fallback of ['packages/shared', 'apps/server', 'apps/web']) {
    if (safeExists(path.join(repoRoot, fallback, 'package.json'))) {
      candidateDirs.add(fallback);
    }
  }

  for (const dirRel of [...candidateDirs].sort()) {
    const pkgPath = path.join(repoRoot, dirRel, 'package.json');
    const pkg = readJsonIfExists(pkgPath);
    if (!pkg || typeof pkg.name !== 'string') continue;
    let entryRel = `${dirRel}/src/index.ts`;
    for (const candidate of [
      `${dirRel}/src/index.ts`,
      `${dirRel}/src/index.tsx`,
      `${dirRel}/src/app.ts`,
      `${dirRel}/src/main.tsx`,
      `${dirRel}/src/index.js`,
    ]) {
      if (safeExists(path.join(repoRoot, candidate))) {
        entryRel = candidate;
        break;
      }
    }
    workspaces.set(pkg.name, { name: pkg.name, dirRel, entryRel });
  }
  return workspaces;
}

function classifyModule(relPath) {
  const isTest =
    relPath.startsWith('tests/') ||
    relPath.includes('/__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath);

  let workspace = 'root';
  if (relPath.startsWith('packages/shared/')) workspace = 'shared';
  else if (relPath.startsWith('packages/')) workspace = relPath.split('/')[1] || 'packages';
  else if (relPath.startsWith('apps/server/')) workspace = 'server';
  else if (relPath.startsWith('apps/web/')) workspace = 'web';
  else if (relPath.startsWith('apps/')) workspace = relPath.split('/')[1] || 'apps';
  else if (relPath.startsWith('scripts/')) workspace = 'scripts';
  else if (relPath.startsWith('tests/')) workspace = 'tests';

  if (isTest) {
    return { workspace, layer: 'test', isEntrypoint: true };
  }
  if (workspace === 'scripts') {
    return { workspace, layer: 'script', isEntrypoint: true };
  }
  if (workspace === 'shared') {
    return {
      workspace,
      layer: 'shared-contract',
      isEntrypoint: relPath === 'packages/shared/src/index.ts',
    };
  }
  if (workspace === 'server') {
    if (/^apps\/server\/src\/(index|app|config)\.ts$/.test(relPath)) {
      return { workspace, layer: 'server-bootstrap', isEntrypoint: true };
    }
    if (relPath.startsWith('apps/server/src/routes/')) {
      return { workspace, layer: 'server-route', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/server/src/services/')) {
      return { workspace, layer: 'server-service', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/server/src/security/')) {
      return { workspace, layer: 'server-security', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/server/src/middleware/')) {
      return { workspace, layer: 'server-middleware', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/server/src/db/')) {
      return { workspace, layer: 'server-db', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/server/src/ws/')) {
      return { workspace, layer: 'server-ws', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/server/src/lib/')) {
      return { workspace, layer: 'server-lib', isEntrypoint: false };
    }
    return { workspace, layer: 'server-other', isEntrypoint: false };
  }
  if (workspace === 'web') {
    if (relPath.startsWith('apps/web/public/worklets/')) {
      return { workspace, layer: 'web-hot-path', isEntrypoint: true };
    }
    if (/^apps\/web\/(vite|capacitor)\.config\./.test(relPath)) {
      return { workspace, layer: 'web-config', isEntrypoint: true };
    }
    if (relPath.endsWith('/ThreeReliefCanvas.tsx')) {
      return { workspace, layer: 'web-3d-lazy', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/web/src/engine/')) {
      const isTypeContract = relPath.endsWith('Types.ts') || relPath.endsWith('.d.ts');
      return {
        workspace,
        layer: isTypeContract ? 'web-engine-contract' : 'web-hot-path',
        isEntrypoint: false,
      };
    }
    if (relPath.startsWith('apps/web/src/state/')) {
      return { workspace, layer: 'web-cold-state', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/web/src/platform/')) {
      return { workspace, layer: 'web-platform', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/web/src/export/')) {
      return { workspace, layer: 'web-export', isEntrypoint: false };
    }
    if (relPath.startsWith('apps/web/src/components/')) {
      return { workspace, layer: 'web-component', isEntrypoint: false };
    }
    if (
      relPath.startsWith('apps/web/src/pages/') ||
      /^apps\/web\/src\/(App|main)\.tsx?$/.test(relPath)
    ) {
      return {
        workspace,
        layer: 'web-page',
        isEntrypoint: /^apps\/web\/src\/(App|main)\.tsx?$/.test(relPath),
      };
    }
    return { workspace, layer: 'web-other', isEntrypoint: false };
  }
  return { workspace, layer: 'other', isEntrypoint: false };
}

function classifyEnvVar(name) {
  if (ALLOWED_CLIENT_ENV.has(name)) return 'public-client';
  if (
    SERVER_SECRET_ENV_NAMES.has(name) ||
    /(?:KEY|SECRET|TOKEN|PASSCODE|PASSWORD|PRIVATE|CREDENTIAL)/i.test(name)
  ) {
    return 'server-secret';
  }
  if (name.startsWith('VITE_')) return 'client-unapproved';
  return 'server-config';
}

function isBannedPackage(specifier) {
  const pkgName = specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : specifier.split('/')[0];
  if (BANNED_PACKAGES.has(pkgName)) return pkgName;
  for (const prefix of BANNED_PREFIXES) {
    if (specifier.startsWith(prefix)) return pkgName;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Module & Route Resolution Helpers
// ---------------------------------------------------------------------------

function resolveLocalModule(fromRel, specifier, existingSet, workspaces) {
  // Workspace package import (e.g. @fingertip/shared or @fingertip/shared/foo)
  for (const [pkgName, info] of workspaces.entries()) {
    if (specifier === pkgName) {
      return existingSet.has(info.entryRel) ? info.entryRel : null;
    }
    if (specifier.startsWith(`${pkgName}/`)) {
      const sub = specifier.slice(pkgName.length + 1);
      const resolved = tryResolveCandidates(`${info.dirRel}/src/${sub}`, existingSet);
      if (resolved) return resolved;
      const direct = tryResolveCandidates(`${info.dirRel}/${sub}`, existingSet);
      if (direct) return direct;
    }
  }

  // Relative import
  if (specifier.startsWith('.')) {
    const fromDir = path.posix.dirname(fromRel);
    const joined = path.posix.normalize(path.posix.join(fromDir, specifier));
    return tryResolveCandidates(joined, existingSet);
  }

  return null;
}

function tryResolveCandidates(basePosix, existingSet) {
  if (existingSet.has(basePosix)) return basePosix;

  // Handle ESM TypeScript NodeNext extensions (.js -> .ts/.tsx, .mjs -> .mts, .cjs -> .cts)
  const stripped = basePosix.replace(/\.(js|jsx|mjs|cjs)$/, '');
  const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
  for (const ext of extensions) {
    const candidate = `${stripped}${ext}`;
    if (existingSet.has(candidate)) return candidate;
  }
  for (const ext of extensions) {
    const indexCandidate = `${stripped}/index${ext}`;
    if (existingSet.has(indexCandidate)) return indexCandidate;
  }
  return null;
}

function normalizeRoutePath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  // Strip protocol + origin if present (e.g. http://localhost:3000/api/explore)
  const originMatch = /^https?:\/\/[^/]+(\/.*)$/.exec(cleaned);
  if (originMatch) {
    cleaned = originMatch[1];
  }
  // Strip query string and fragment
  const qIdx = cleaned.indexOf('?');
  if (qIdx >= 0) cleaned = cleaned.slice(0, qIdx);
  const hIdx = cleaned.indexOf('#');
  if (hIdx >= 0) cleaned = cleaned.slice(0, hIdx);

  // Extract path starting at first recognized root if template had base prefix (linear scan, ReDoS-safe)
  for (const root of ['/api/', '/healthz', '/readyz', '/feel/', '/ws/']) {
    const idx = cleaned.indexOf(root);
    if (idx >= 0) {
      cleaned = cleaned.slice(idx);
      break;
    }
  }
  if (!cleaned.startsWith('/')) return null;

  // Collapse duplicate slashes & strip trailing slash (except root)
  cleaned = cleaned.replace(/\/{2,}/g, '/');
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }

  // Normalize :param segments and template placeholders (:expr)
  const normalized = cleaned
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':') || seg === ':param') return ':param';
      return seg;
    })
    .join('/');

  return { raw: cleaned, normalized };
}

function extractStringOrTemplatePath(ts, node, localVars = null) {
  if (ts.isIdentifier(node) && localVars && localVars.has(node.text)) {
    return localVars.get(node.text);
  }
  if (ts.isConditionalExpression(node)) {
    return (
      extractStringOrTemplatePath(ts, node.whenFalse, localVars) ||
      extractStringOrTemplatePath(ts, node.whenTrue, localVars)
    );
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      // Only treat the first interpolation before a slash as optional base URL prefix
      const isLeadingBase =
        out.length === 0 && (span.literal.text.startsWith('/') || span.literal.text.startsWith('http'));
      out += isLeadingBase ? '' : ':param';
      out += span.literal.text;
    }
    return out;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = extractStringOrTemplatePath(ts, node.left, localVars);
    const right = extractStringOrTemplatePath(ts, node.right, localVars);
    if (left !== null && right !== null) return left + right;
    if (right !== null && right.startsWith('/')) return right;
    if (left !== null && left.startsWith('/')) return `${left}:param`;
  }
  return null;
}

function extractMethodFromOptions(ts, node) {
  if (!node || !ts.isObjectLiteralExpression(node)) return null;
  for (const prop of node.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      ((ts.isIdentifier(prop.name) && prop.name.text === 'method') ||
        (ts.isStringLiteral(prop.name) && prop.name.text === 'method'))
    ) {
      if (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer)) {
        return prop.initializer.text.toUpperCase();
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// AST Analysis of a Single Source File
// ---------------------------------------------------------------------------

function analyzeSourceFile(ts, relPath, content, existingSet, workspaces) {
  const scriptKind = relPath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : relPath.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : relPath.endsWith('.js') || relPath.endsWith('.mjs') || relPath.endsWith('.cjs')
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;

  const sf = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, scriptKind);
  const { workspace, layer, isEntrypoint } = classifyModule(relPath);

  const exports = [];
  const exportNames = new Set();
  const externalPackages = new Set();
  const staticEdges = []; // { kind, to, symbols, line }
  const reExportTargets = []; // { to, names: string[] | ['*'] }
  const registeredRoutes = []; // { method, rawPath, normalizedPath, line }
  const calledRoutes = []; // { method, rawPath, normalizedPath, line }
  const wsEvents = []; // { kind: 'HANDLES_WS'|'CONNECTS_WS', channel, line }
  const envReads = []; // { name, source: 'process.env'|'import.meta.env', line }
  const partners = []; // { partner, detail, line }
  const dbTables = []; // { table, op, line }
  const assetLoads = []; // { assetPath, line }
  const securitySinks = []; // { sink, line }
  const localStrVars = new Map(); // varName -> extracted string/template path

  function lineOf(node) {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  function hasExportModifier(node) {
    return Boolean(
      node.modifiers && node.modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    );
  }

  function addExport(name, kind) {
    if (!name || exportNames.has(`${kind}:${name}`)) return;
    exportNames.add(`${kind}:${name}`);
    exports.push({ name, kind });
  }

  function recordImportSpecifier(specifier, kind, symbols, line) {
    const resolved = resolveLocalModule(relPath, specifier, existingSet, workspaces);
    if (resolved) {
      staticEdges.push({ kind, to: resolved, symbols, line });
    } else if (!specifier.startsWith('.')) {
      externalPackages.add(specifier);
      if (specifier === '@google/genai') {
        partners.push({ partner: 'gemini', detail: '@google/genai', line });
      }
    }
  }

  function scanStringSignals(text, line) {
    // Gemini model IDs
    const geminiMatches = text.match(/\bgemini-[a-z0-9][a-z0-9.-]{1,40}\b/g);
    if (geminiMatches) {
      for (const m of geminiMatches) {
        partners.push({ partner: 'gemini', detail: m, line });
      }
    }
    // Gradium & Tavily hosts
    if (text.includes('api.gradium.ai')) {
      if (layer !== 'server-bootstrap') {
        partners.push({ partner: 'gradium', detail: 'api.gradium.ai', line });
      }
      if (
        text.includes('wss://api.gradium.ai') &&
        layer !== 'server-bootstrap' &&
        layer !== 'shared-contract'
      ) {
        wsEvents.push({
          kind: workspace === 'web' ? 'CONNECTS_WS' : 'HANDLES_WS',
          channel: 'wss://api.gradium.ai',
          line,
        });
      }
    }
    if (text.includes('api.tavily.com')) {
      partners.push({ partner: 'tavily', detail: 'api.tavily.com', line });
    }
    // WebSocket app channels
    for (const wsPath of ['/ws/experience', '/ws/stage', '/ws/voice']) {
      if (text.includes(wsPath)) {
        wsEvents.push({
          kind: workspace === 'server' ? 'HANDLES_WS' : 'CONNECTS_WS',
          channel: wsPath,
          line,
        });
      }
    }
    // Static worklet / plate assets
    const workletMatch = /\/worklets\/[A-Za-z0-9_.-]+\.js/.exec(text);
    if (workletMatch) {
      assetLoads.push({ assetPath: workletMatch[0], line });
    }
    const plateMatch = /\/plates\/[A-Za-z0-9_.-]+\.(?:json|svg|png)/.exec(text);
    if (plateMatch) {
      assetLoads.push({ assetPath: plateMatch[0], line });
    }
    // SQLite table names in server-db or server modules (linear token scan, ReDoS-safe)
    if (workspace === 'server' || layer === 'test') {
      const tokens = text
        .replace(/[^A-Za-z0-9_]+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean);
      const hasSelect = tokens.some((tok) => tok.toUpperCase() === 'SELECT');
      const skipNames = new Set(['SELECT', 'WHERE', 'VALUES', 'SET', 'TABLE', 'INDEX', 'PRAGMA', 'THE', 'THIS', 'IF']);
      for (let i = 0; i < tokens.length; i += 1) {
        const up = tokens[i].toUpperCase();
        let op = null;
        let tblIdx = -1;
        if (up === 'CREATE' && tokens[i + 1]?.toUpperCase() === 'TABLE') {
          op = 'CREATE';
          tblIdx =
            tokens[i + 2]?.toUpperCase() === 'IF' &&
            tokens[i + 3]?.toUpperCase() === 'NOT' &&
            tokens[i + 4]?.toUpperCase() === 'EXISTS'
              ? i + 5
              : i + 2;
        } else if (up === 'INTO' && i > 0 && tokens.slice(Math.max(0, i - 3), i).some((x) => x.toUpperCase() === 'INSERT')) {
          op = 'INSERT';
          tblIdx = i + 1;
        } else if (up === 'UPDATE') {
          op = 'UPDATE';
          tblIdx = i + 1;
        } else if (up === 'FROM' && (hasSelect || tokens[i - 1]?.toUpperCase() === 'DELETE')) {
          op = tokens[i - 1]?.toUpperCase() === 'DELETE' ? 'DELETE' : 'FROM';
          tblIdx = i + 1;
        }
        const candidate = tblIdx >= 0 ? tokens[tblIdx] : null;
        if (
          op &&
          candidate &&
          /^[a-zA-Z_][a-zA-Z0-9_]{1,48}$/.test(candidate) &&
          !skipNames.has(candidate.toUpperCase())
        ) {
          dbTables.push({ table: candidate, op, line });
        }
      }
    }
  }

  function visit(node) {
    // 1. Static imports
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const line = lineOf(node);
      const clause = node.importClause;
      if (!clause) {
        recordImportSpecifier(spec, 'IMPORTS', ['*side-effect*'], line);
      } else {
        const runtimeSyms = [];
        const typeSyms = [];
        if (clause.name) {
          if (clause.isTypeOnly) typeSyms.push('default');
          else runtimeSyms.push('default');
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            if (clause.isTypeOnly) typeSyms.push('*');
            else runtimeSyms.push('*');
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              const importedName = el.propertyName ? el.propertyName.text : el.name.text;
              if (clause.isTypeOnly || el.isTypeOnly) typeSyms.push(importedName);
              else runtimeSyms.push(importedName);
            }
          }
        }
        if (runtimeSyms.length > 0) {
          recordImportSpecifier(spec, 'IMPORTS', runtimeSyms.sort(), line);
        }
        if (typeSyms.length > 0) {
          recordImportSpecifier(spec, 'IMPORTS_TYPE', typeSyms.sort(), line);
        }
      }
    }

    // 2. Re-exports (`export * from` / `export { a } from`)
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const line = lineOf(node);
      const names = [];
      if (!node.exportClause) {
        names.push('*');
      } else if (ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          const orig = el.propertyName ? el.propertyName.text : el.name.text;
          const exported = el.name.text;
          names.push(orig);
          addExport(exported, 're-export');
        }
      } else if (ts.isNamespaceExport(node.exportClause)) {
        names.push('*');
        addExport(node.exportClause.name.text, 're-export');
      }
      const resolved = resolveLocalModule(relPath, spec, existingSet, workspaces);
      if (resolved) {
        staticEdges.push({ kind: 'RE_EXPORTS', to: resolved, symbols: names.sort(), line });
        reExportTargets.push({ to: resolved, names });
      } else if (!spec.startsWith('.')) {
        externalPackages.add(spec);
      }
    }

    // 3. Exported declarations
    if (hasExportModifier(node)) {
      if (ts.isFunctionDeclaration(node) && node.name) addExport(node.name.text, 'function');
      else if (ts.isClassDeclaration(node) && node.name) addExport(node.name.text, 'class');
      else if (ts.isInterfaceDeclaration(node)) addExport(node.name.text, 'interface');
      else if (ts.isTypeAliasDeclaration(node)) addExport(node.name.text, 'type');
      else if (ts.isEnumDeclaration(node)) addExport(node.name.text, 'enum');
      else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) addExport(decl.name.text, 'const');
        }
      }
    }
    if (ts.isExportAssignment(node)) {
      addExport('default', 'const');
    }

    // 4. Dynamic imports (`import('...')`)
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1
    ) {
      const arg0 = node.arguments[0];
      if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
        recordImportSpecifier(arg0.text, 'DYNAMIC_IMPORTS', ['*'], lineOf(node));
      }
    }

    // 5. Security sinks (JSX dangerouslySetInnerHTML, innerHTML, eval, new Function)
    if (ts.isJsxAttribute(node) && node.name.getText(sf) === 'dangerouslySetInnerHTML') {
      securitySinks.push({ sink: 'dangerouslySetInnerHTML', line: lineOf(node) });
    }
    if (ts.isPropertyAccessExpression(node)) {
      const propName = node.name.text;
      if (propName === 'innerHTML' || propName === 'outerHTML' || propName === 'insertAdjacentHTML') {
        securitySinks.push({ sink: propName, line: lineOf(node) });
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'eval') {
      securitySinks.push({ sink: 'eval()', line: lineOf(node) });
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Function') {
      securitySinks.push({ sink: 'new Function()', line: lineOf(node) });
    }

    // 6. Environment variable reads: process.env.X, process.env['X'], import.meta.env.X
    if (ts.isPropertyAccessExpression(node)) {
      const exprText = node.expression.getText(sf);
      if (exprText === 'process.env') {
        envReads.push({ name: node.name.text, source: 'process.env', line: lineOf(node) });
      } else if (exprText === 'import.meta.env') {
        envReads.push({ name: node.name.text, source: 'import.meta.env', line: lineOf(node) });
      }
    }
    if (ts.isElementAccessExpression(node) && node.argumentExpression) {
      const exprText = node.expression.getText(sf);
      if (
        (exprText === 'process.env' || exprText === 'import.meta.env') &&
        (ts.isStringLiteral(node.argumentExpression) ||
          ts.isNoSubstitutionTemplateLiteral(node.argumentExpression))
      ) {
        envReads.push({
          name: node.argumentExpression.text,
          source: exprText,
          line: lineOf(node),
        });
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      (node.initializer.getText(sf) === 'process.env' ||
        node.initializer.getText(sf) === 'import.meta.env')
    ) {
      const src = node.initializer.getText(sf);
      for (const el of node.name.elements) {
        const key = el.propertyName ? el.propertyName.getText(sf) : el.name.getText(sf);
        if (/^[A-Z0-9_]+$/i.test(key)) {
          envReads.push({ name: key, source: src, line: lineOf(el) });
        }
      }
    }

    // Track local string/template path variables (e.g. `const primaryUrl = \`${base}/api/explore\``)
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const extracted = extractStringOrTemplatePath(ts, node.initializer, localStrVars);
      if (extracted && /(?:^|\/)(?:api\/|healthz|readyz|feel\/|ws\/|worklets\/|plates\/)/.test(extracted)) {
        localStrVars.set(node.name.text, extracted);
      }
    }

    // 6b. Safe Map/helper env reads (e.g., `envMap.get('PORT')`, `readOptionalValue(envMap, 'ESPRESSO_API_KEY')`)
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const calleeText = node.expression.getText(sf);
      const arg0Text = node.arguments[0].getText(sf);
      if (
        (/\benv/i.test(calleeText) || /\benv/i.test(arg0Text)) &&
        workspace !== 'web'
      ) {
        for (const arg of node.arguments) {
          if (
            (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) &&
            /^[A-Z][A-Z0-9_]{2,48}$/.test(arg.text) &&
            !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'UTF8', 'HEX', 'BASE64'].includes(arg.text)
          ) {
            envReads.push({ name: arg.text, source: 'env-helper', line: lineOf(arg) });
          }
        }
      }
    }

    // 6c. Partner model literals (`model: 'espresso'`)
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'model' &&
      (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer)) &&
      node.initializer.text === 'espresso'
    ) {
      partners.push({ partner: 'espresso', detail: 'model:espresso', line: lineOf(node) });
    }

    // 7. HTTP Route registration (server) & Route calls (web / tests)
    if (ts.isCallExpression(node)) {
      const line = lineOf(node);
      const expr = node.expression;

      // Server Hono route registration: app.get('/api/...', ...) or router.post(...)
      let isServerRouteRegistration = false;
      if (
        workspace === 'server' &&
        layer !== 'test' &&
        ts.isPropertyAccessExpression(expr) &&
        HTTP_METHODS.has(expr.name.text.toLowerCase()) &&
        node.arguments.length >= 2
      ) {
        const receiver = expr.expression.getText(sf);
        if (/(?:app|router|hono|routes?)$/i.test(receiver)) {
          const rawStr = extractStringOrTemplatePath(ts, node.arguments[0], localStrVars);
          if (rawStr && rawStr.startsWith('/')) {
            const norm = normalizeRoutePath(rawStr);
            if (norm) {
              isServerRouteRegistration = true;
              registeredRoutes.push({
                method: expr.name.text.toUpperCase(),
                rawPath: norm.raw,
                normalizedPath: norm.normalized,
                line,
              });
            }
          }
        }
      }

      // Client or test HTTP calls: fetch(...), fetchJson(...), requestJson(...), app.request(...), apiClient.*(...)
      if (!isServerRouteRegistration && node.arguments.length >= 1) {
        let isHttpCall = false;
        let inferredMethod = null;

        if (
          ts.isIdentifier(expr) &&
          (expr.text === 'fetch' ||
            /^(?:fetch|request|http|api)[A-Z]/.test(expr.text))
        ) {
          isHttpCall = true;
          if (/Post/i.test(expr.text)) inferredMethod = 'POST';
          else if (/Put/i.test(expr.text)) inferredMethod = 'PUT';
          else if (/Patch/i.test(expr.text)) inferredMethod = 'PATCH';
          else if (/Delete/i.test(expr.text)) inferredMethod = 'DELETE';
          else if (/Get/i.test(expr.text)) inferredMethod = 'GET';
        } else if (ts.isPropertyAccessExpression(expr)) {
          const prop = expr.name.text;
          const recv = expr.expression.getText(sf);
          if (
            prop === 'request' ||
            (recv.toLowerCase().includes('api') && ['get', 'post', 'put', 'patch', 'delete', 'stream', 'fetch', 'request'].includes(prop.toLowerCase()))
          ) {
            isHttpCall = true;
            if (HTTP_METHODS.has(prop.toLowerCase())) {
              inferredMethod = prop.toUpperCase();
            }
          }
          if (prop === 'addModule' && recv.toLowerCase().includes('audioworklet')) {
            const assetStr = extractStringOrTemplatePath(ts, node.arguments[0], localStrVars);
            if (assetStr) {
              assetLoads.push({ assetPath: assetStr, line });
            }
          }
        }

        if (isHttpCall) {
          const rawStr = extractStringOrTemplatePath(ts, node.arguments[0], localStrVars);
          if (rawStr && /(?:^|\/)(?:api\/|healthz|readyz|feel\/)/.test(rawStr)) {
            const norm = normalizeRoutePath(rawStr);
            if (norm) {
              const optMethod = extractMethodFromOptions(ts, node.arguments[1]);
              calledRoutes.push({
                method: optMethod || inferredMethod || 'GET',
                rawPath: norm.raw,
                normalizedPath: norm.normalized,
                line,
              });
            }
          }
        }
      }
    }

    // 8. `new EventSource('/api/...')` and `new WebSocket('/ws/...')`
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.arguments?.length) {
      const ctor = node.expression.text;
      const rawStr = extractStringOrTemplatePath(ts, node.arguments[0]);
      if (ctor === 'EventSource' && rawStr) {
        const norm = normalizeRoutePath(rawStr);
        if (norm) {
          calledRoutes.push({
            method: 'GET',
            rawPath: norm.raw,
            normalizedPath: norm.normalized,
            line: lineOf(node),
          });
        }
      } else if (ctor === 'WebSocket' && rawStr) {
        const norm = normalizeRoutePath(rawStr);
        const channel = norm ? norm.normalized : rawStr;
        wsEvents.push({
          kind: workspace === 'server' ? 'HANDLES_WS' : 'CONNECTS_WS',
          channel,
          line: lineOf(node),
        });
      }
    }

    // 9. String literal signals (partners, WS paths, SQL tables, assets)
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      scanStringSignals(node.text, lineOf(node));
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);

  // Espresso partner signal if reading ESPRESSO_BASE_URL or ESPRESSO_API_KEY
  for (const ev of envReads) {
    if (ev.name === 'ESPRESSO_BASE_URL' || ev.name === 'ESPRESSO_API_KEY') {
      partners.push({ partner: 'espresso', detail: ev.name, line: ev.line });
    } else if (ev.name === 'GRADIUM_API_KEY') {
      partners.push({ partner: 'gradium', detail: ev.name, line: ev.line });
    } else if (ev.name === 'TAVILY_API_KEY') {
      partners.push({ partner: 'tavily', detail: ev.name, line: ev.line });
    } else if (ev.name === 'GEMINI_API_KEY') {
      partners.push({ partner: 'gemini', detail: ev.name, line: ev.line });
    }
  }

  exports.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));

  const loc = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;

  return {
    id: relPath,
    kind: 'module',
    workspace,
    layer,
    isEntrypoint,
    sha256: shortSha256(content),
    loc,
    exports,
    externalPackages: [...externalPackages].sort(),
    staticEdges,
    reExportTargets,
    registeredRoutes,
    calledRoutes,
    wsEvents,
    envReads,
    partners,
    dbTables,
    assetLoads,
    securitySinks,
  };
}

// ---------------------------------------------------------------------------
// Graph Builder (Layer A + Layer B Cross-Check + Diagnostics)
// ---------------------------------------------------------------------------

function buildGraph(repoRoot) {
  const ts = loadTypeScript(repoRoot);
  const workspaces = discoverWorkspaces(repoRoot);

  // Discover all source files
  const sourceFiles = [];
  for (const dir of SCAN_ROOTS) {
    walkFiles(
      path.join(repoRoot, dir),
      repoRoot,
      (rel) => SOURCE_EXTENSIONS.has(path.posix.extname(rel)),
      sourceFiles
    );
  }
  // Include root vite/vitest/playwright/eslint configs if present? Keep focused on app/package/script/test sources
  sourceFiles.sort();
  const existingSet = new Set(sourceFiles);

  // Discover static assets under apps/web/public
  const publicDir = path.join(repoRoot, 'apps/web/public');
  const publicAssets = new Set(
    walkFiles(publicDir, repoRoot, () => true).map(
      (rel) => '/' + rel.replace(/^apps\/web\/public\//, '')
    )
  );

  // Analyze every source file
  const analyses = [];
  const analysisById = new Map();
  for (const rel of sourceFiles) {
    const full = assertInsideRoot(repoRoot, path.join(repoRoot, rel));
    const content = safeReadUtf8(full);
    const result = analyzeSourceFile(ts, rel, content, existingSet, workspaces);
    analyses.push(result);
    analysisById.set(rel, result);
  }

  // Build canonical nodes & edges maps (deduplicated & deterministically sorted)
  const nodesMap = new Map();
  const edgeMap = new Map();

  function upsertNode(node) {
    if (!nodesMap.has(node.id)) {
      nodesMap.set(node.id, node);
    } else {
      const existing = nodesMap.get(node.id);
      if (node.registered === true) {
        existing.registered = true;
      }
      if (node.exists === true) {
        existing.exists = true;
      }
      if (node.rawPaths) {
        existing.rawPaths = [...new Set([...(existing.rawPaths || []), ...node.rawPaths])].sort();
      }
      if (node.details) {
        existing.details = [...new Set([...(existing.details || []), ...node.details])].sort();
      }
    }
  }

  function addEdge(edge) {
    const symKey = edge.symbols ? edge.symbols.join(',') : '';
    const key = `${edge.from}|${edge.kind}|${edge.to}|${symKey}`;
    if (!edgeMap.has(key)) {
      edgeMap.set(key, edge);
    }
  }

  // Register module nodes
  for (const a of analyses) {
    upsertNode({
      id: a.id,
      kind: 'module',
      workspace: a.workspace,
      layer: a.layer,
      isEntrypoint: a.isEntrypoint,
      sha256: a.sha256,
      loc: a.loc,
      exports: a.exports,
      externalPackages: a.externalPackages,
    });
  }

  // Populate edges & virtual cross-boundary nodes
  for (const a of analyses) {
    for (const se of a.staticEdges) {
      addEdge({
        from: a.id,
        to: se.to,
        kind: se.kind,
        symbols: se.symbols,
        line: se.line,
      });
      if (a.layer === 'test') {
        const target = analysisById.get(se.to);
        if (target && target.layer !== 'test') {
          addEdge({ from: a.id, to: se.to, kind: 'TESTS' });
        }
      }
    }

    for (const r of a.registeredRoutes) {
      const routeId = `route:${r.method} ${r.normalizedPath}`;
      upsertNode({
        id: routeId,
        kind: 'endpoint',
        method: r.method,
        path: r.normalizedPath,
        rawPaths: [r.rawPath],
        registered: true,
      });
      addEdge({ from: a.id, to: routeId, kind: 'REGISTERS_ROUTE', line: r.line });
    }

    for (const r of a.calledRoutes) {
      const routeId = `route:${r.method} ${r.normalizedPath}`;
      if (!nodesMap.has(routeId)) {
        upsertNode({
          id: routeId,
          kind: 'endpoint',
          method: r.method,
          path: r.normalizedPath,
          rawPaths: [r.rawPath],
          registered: false,
        });
      }
      addEdge({ from: a.id, to: routeId, kind: 'CALLS_ROUTE', line: r.line });
    }

    for (const ws of a.wsEvents) {
      const wsId = `ws:${ws.channel}`;
      upsertNode({ id: wsId, kind: 'ws_channel', channel: ws.channel });
      addEdge({ from: a.id, to: wsId, kind: ws.kind, line: ws.line });
    }

    for (const ev of a.envReads) {
      const envId = `env:${ev.name}`;
      upsertNode({
        id: envId,
        kind: 'env_var',
        name: ev.name,
        classification: classifyEnvVar(ev.name),
      });
      addEdge({ from: a.id, to: envId, kind: 'READS_ENV', source: ev.source, line: ev.line });
    }

    for (const p of a.partners) {
      const partnerId = `partner:${p.partner}`;
      upsertNode({ id: partnerId, kind: 'partner', name: p.partner, details: [p.detail] });
      addEdge({ from: a.id, to: partnerId, kind: 'CALLS_PARTNER', detail: p.detail, line: p.line });
    }

    for (const t of a.dbTables) {
      const tableId = `table:${t.table}`;
      upsertNode({ id: tableId, kind: 'db_table', name: t.table });
      addEdge({ from: a.id, to: tableId, kind: 'TOUCHES_TABLE', op: t.op, line: t.line });
    }

    for (const asset of a.assetLoads) {
      const assetId = `asset:${asset.assetPath}`;
      upsertNode({
        id: assetId,
        kind: 'asset',
        path: asset.assetPath,
        exists: publicAssets.has(asset.assetPath),
      });
      addEdge({ from: a.id, to: assetId, kind: 'LOADS_ASSET', line: asset.line });
    }
  }

  // Link tests that hit an HTTP endpoint to the server module that registers it
  const routeRegistrars = new Map();
  for (const edge of edgeMap.values()) {
    if (edge.kind === 'REGISTERS_ROUTE') {
      if (!routeRegistrars.has(edge.to)) routeRegistrars.set(edge.to, []);
      routeRegistrars.get(edge.to).push(edge.from);
    }
  }
  for (const edge of [...edgeMap.values()]) {
    if (edge.kind === 'CALLS_ROUTE') {
      const caller = analysisById.get(edge.from);
      if (caller?.layer === 'test') {
        for (const registrar of routeRegistrars.get(edge.to) || []) {
          addEdge({ from: edge.from, to: registrar, kind: 'TESTS' });
        }
      }
    }
  }

  // Expand barrel symbol ownership (`packages/shared/src/index.ts` -> origin module)
  const barrelOrigins = computeBarrelOrigins(analyses);

  const nodes = [...nodesMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  const edges = [...edgeMap.values()].sort(
    (a, b) =>
      a.from.localeCompare(b.from) ||
      a.kind.localeCompare(b.kind) ||
      a.to.localeCompare(b.to)
  );

  // Load Layer B contracts overlay if present
  const contractsPath = path.join(repoRoot, DEFAULT_OUT_REL, 'contracts.json');
  const contracts = readJsonIfExists(contractsPath);

  // Run all bug & architectural drift diagnostics
  const diagnostics = runDiagnostics({
    nodes,
    nodesMap,
    edges,
    analyses,
    analysisById,
    contracts,
  });

  // Compute deterministic digest over canonical structural graph (no timestamps!)
  const structuralPayload = JSON.stringify({
    schemaVersion: GRAPH_SCHEMA_VERSION,
    nodes,
    edges,
  });
  const graphDigest = shortSha256(structuralPayload);

  // Compute summary stats
  const counts = {
    modules: nodes.filter((n) => n.kind === 'module').length,
    endpoints: nodes.filter((n) => n.kind === 'endpoint').length,
    wsChannels: nodes.filter((n) => n.kind === 'ws_channel').length,
    envVars: nodes.filter((n) => n.kind === 'env_var').length,
    partners: nodes.filter((n) => n.kind === 'partner').length,
    dbTables: nodes.filter((n) => n.kind === 'db_table').length,
    assets: nodes.filter((n) => n.kind === 'asset').length,
    edges: edges.length,
    errors: diagnostics.filter((d) => d.severity === 'ERROR').length,
    warnings: diagnostics.filter((d) => d.severity === 'WARN').length,
  };

  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    graphDigest,
    counts,
    workspaces: [...workspaces.values()].sort((a, b) => a.name.localeCompare(b.name)),
    barrelOrigins,
    nodes,
    edges,
    diagnostics,
  };
}

function computeBarrelOrigins(analyses) {
  const byId = new Map(analyses.map((a) => [a.id, a]));
  const result = {}; // barrelId -> { symbolName: originModuleId }

  for (const a of analyses) {
    if (a.reExportTargets.length === 0) continue;
    const map = {};
    for (const target of a.reExportTargets) {
      const targetMod = byId.get(target.to);
      if (!targetMod) continue;
      if (target.names.includes('*')) {
        for (const exp of targetMod.exports) {
          map[exp.name] = target.to;
        }
      } else {
        for (const n of target.names) {
          map[n] = target.to;
        }
      }
    }
    if (Object.keys(map).length > 0) {
      const sorted = {};
      for (const k of Object.keys(map).sort()) {
        sorted[k] = map[k];
      }
      result[a.id] = sorted;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Tarjan Strongly Connected Components (Circular Dependency Detection)
// ---------------------------------------------------------------------------

function findCycles(nodes, edges, allowedEdgeKinds) {
  const adj = new Map();
  for (const n of nodes) {
    if (n.kind === 'module') adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!allowedEdgeKinds.has(e.kind)) continue;
    if (adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from).push(e.to);
    }
  }

  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      while (true) {
        const w = stack.pop();
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1) {
        cycles.push(scc.sort());
      } else if (scc.length === 1 && (adj.get(v) || []).includes(v)) {
        cycles.push(scc);
      }
    }
  }

  for (const v of [...adj.keys()].sort()) {
    if (!indices.has(v)) strongConnect(v);
  }
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------------------------------------------------------------------------
// Bug & Architectural Invariant Diagnostics
// ---------------------------------------------------------------------------

function runDiagnostics({ nodes, nodesMap, edges, analyses, analysisById, contracts }) {
  const diags = [];
  const addDiag = (severity, code, nodeId, message, fixHint, relatedIds = []) => {
    diags.push({ severity, code, nodeId, message, fixHint, relatedIds });
  };

  // Precompute incoming edges per node
  const incomingByNode = new Map();
  const testIncomingByNode = new Map();
  for (const e of edges) {
    if (!incomingByNode.has(e.to)) incomingByNode.set(e.to, []);
    incomingByNode.get(e.to).push(e);
    if (e.kind === 'TESTS') {
      if (!testIncomingByNode.has(e.to)) testIncomingByNode.set(e.to, []);
      testIncomingByNode.get(e.to).push(e.from);
    }
  }

  // 1. Workspace & Layer Boundary Rules
  for (const e of edges) {
    if (e.kind !== 'IMPORTS' && e.kind !== 'IMPORTS_TYPE' && e.kind !== 'DYNAMIC_IMPORTS' && e.kind !== 'RE_EXPORTS') {
      continue;
    }
    const fromMod = analysisById.get(e.from);
    const toMod = analysisById.get(e.to);
    if (!fromMod || !toMod) continue;
    if (fromMod.layer === 'test' || fromMod.layer === 'script') continue;

    if (fromMod.workspace === 'shared' && (toMod.workspace === 'server' || toMod.workspace === 'web')) {
      addDiag(
        'ERROR',
        'BOUNDARY_VIOLATION',
        fromMod.id,
        `Shared contract module imports app module ${toMod.id}.`,
        'Move shared types/helpers into packages/shared; packages/shared must never depend on apps/*.',
        [toMod.id]
      );
    }
    if (fromMod.workspace === 'web' && toMod.workspace === 'server') {
      addDiag(
        'ERROR',
        'BOUNDARY_VIOLATION',
        fromMod.id,
        `Web client module imports server module ${toMod.id}.`,
        'Share DTOs/schemas via @fingertip/shared and communicate over HTTP/SSE/WS.',
        [toMod.id]
      );
    }
    if (fromMod.workspace === 'server' && toMod.workspace === 'web') {
      addDiag(
        'ERROR',
        'BOUNDARY_VIOLATION',
        fromMod.id,
        `Server module imports web module ${toMod.id}.`,
        'Move shared logic into packages/shared.',
        [toMod.id]
      );
    }
    // ThreeReliefCanvas.tsx must be lazy-loaded only
    if (toMod.layer === 'web-3d-lazy' && e.kind === 'IMPORTS') {
      addDiag(
        'ERROR',
        'LAZY_BUDGET_VIOLATION',
        fromMod.id,
        `Static eager import of ${toMod.id} pulls Three.js into the critical bundle.`,
        'Import ThreeReliefCanvas strictly via React.lazy(() => import(...)).',
        [toMod.id]
      );
    }
  }

  // 2. External package rules, Hot-Path React ban, Security sinks, Secret leaks
  for (const a of analyses) {
    // Banned packages
    for (const pkg of a.externalPackages) {
      const banned = isBannedPackage(pkg);
      if (banned) {
        addDiag(
          'ERROR',
          'BANNED_PACKAGE_IMPORT',
          a.id,
          `Imports banned package "${banned}".`,
          'Replace with an approved package from docs/ARCHITECTURE-AND-PACKAGES.md.'
        );
      }
      if (a.layer === 'web-hot-path' && (pkg === 'react' || pkg === 'react-dom' || pkg.startsWith('react/'))) {
        addDiag(
          'ERROR',
          'HOT_PATH_REACT_IMPORT',
          a.id,
          `120Hz Hot-Path engine module imports "${pkg}".`,
          'Keep apps/web/src/engine/* imperative with zero React imports; push discrete transitions via Zustand getState().'
        );
      }
      if (
        a.workspace === 'web' &&
        a.layer !== 'web-3d-lazy' &&
        a.layer !== 'web-export' &&
        a.layer !== 'test' &&
        (pkg === 'three' || pkg.startsWith('three/'))
      ) {
        addDiag(
          'ERROR',
          'LAZY_BUDGET_VIOLATION',
          a.id,
          `Critical-path web module imports "${pkg}" outside lazy 3D/export modules.`,
          'Isolate Three.js strictly inside React.lazy() ThreeReliefCanvas.tsx or lazy stlExporter.ts.'
        );
      }
      if (
        (a.workspace === 'server' || a.workspace === 'shared' || a.workspace === 'web') &&
        a.layer !== 'test' &&
        (pkg === 'child_process' || pkg === 'node:child_process')
      ) {
        addDiag(
          'ERROR',
          'SECURITY_SINK_DETECTED',
          a.id,
          `Runtime module imports "${pkg}".`,
          'Remove child_process from runtime application code (Aikido SAST rule).'
        );
      }
    }

    // Security sinks
    if (a.layer !== 'test' && a.layer !== 'script') {
      for (const sink of a.securitySinks) {
        addDiag(
          'ERROR',
          'SECURITY_SINK_DETECTED',
          a.id,
          `Forbidden sink "${sink.sink}" at line ${sink.line}.`,
          'Use DOMParser("image/svg+xml") allowlist node cloning or safe DOM APIs; never eval/innerHTML/dangerouslySetInnerHTML.'
        );
      }
    }

    // Client secret & env boundary checks
    if (a.workspace === 'web' && a.layer !== 'test' && a.layer !== 'web-config') {
      for (const ev of a.envReads) {
        if (ev.source === 'process.env' || !ALLOWED_CLIENT_ENV.has(ev.name)) {
          addDiag(
            'ERROR',
            'SECRET_BOUNDARY_LEAK',
            a.id,
            `Web module reads forbidden env var "${ev.source}.${ev.name}" (line ${ev.line}).`,
            'Only import.meta.env.VITE_API_BASE_URL (and Vite built-ins) are permitted in apps/web; keep all other env/secrets server-side.',
            [`env:${ev.name}`]
          );
        }
      }
    }
  }

  // 3. Circular runtime dependencies
  const runtimeCycles = findCycles(nodes, edges, new Set(['IMPORTS', 'RE_EXPORTS']));
  for (const cycle of runtimeCycles) {
    addDiag(
      'ERROR',
      'CIRCULAR_DEPENDENCY',
      cycle[0],
      `Runtime circular dependency cycle: ${cycle.join(' -> ')} -> ${cycle[0]}`,
      'Extract shared types or interfaces into a lower-layer module or use `import type`.'
      ,
      cycle
    );
  }

  // 4. Cross-Boundary HTTP Route Drift
  const fallbackRouteSet = new Set(
    Array.isArray(contracts?.ignoredFallbackRoutes)
      ? contracts.ignoredFallbackRoutes.map((r) => `route:${r}`)
      : []
  );
  const registeredEndpoints = new Map(); // normalizedPath -> Set<method>
  for (const n of nodes) {
    if (n.kind === 'endpoint' && n.registered) {
      if (!registeredEndpoints.has(n.path)) registeredEndpoints.set(n.path, new Set());
      registeredEndpoints.get(n.path).add(n.method);
    }
  }
  for (const n of nodes) {
    if (n.kind !== 'endpoint') continue;
    if (!n.registered && !fallbackRouteSet.has(n.id)) {
      const callers = (incomingByNode.get(n.id) || [])
        .filter((e) => e.kind === 'CALLS_ROUTE')
        .map((e) => e.from);
      const samePathMethods = registeredEndpoints.get(n.path);
      const hint = samePathMethods
        ? `Path ${n.path} IS registered for [${[...samePathMethods].join(', ')}] — verify HTTP method mismatch.`
        : `Register ${n.method} ${n.path} on the Hono server (and wire it in apps/server/src/app.ts) or fix the client URL typo.`;
      addDiag(
        'ERROR',
        'BROKEN_ROUTE_CALL',
        n.id,
        `Route ${n.method} ${n.path} is called by ${callers.join(', ')} but not registered on server.`,
        hint,
        callers
      );
    }
  }

  // 5. Missing static runtime assets (/worklets/*, /plates/*)
  for (const n of nodes) {
    if (n.kind === 'asset' && n.exists === false) {
      const loaders = (incomingByNode.get(n.id) || []).map((e) => e.from);
      addDiag(
        'ERROR',
        'MISSING_STATIC_ASSET',
        n.id,
        `Referenced public asset "${n.path}" does not exist under apps/web/public/.`,
        `Create apps/web/public${n.path} or fix the asset URL in ${loaders.join(', ')}.`,
        loaders
      );
    }
  }

  // 6. Unwired server routes / WS hubs / middleware (classic parallel-agent bug)
  for (const a of analyses) {
    if (a.layer === 'server-route' || a.layer === 'server-ws' || a.layer === 'server-middleware') {
      const incomingRuntime = (incomingByNode.get(a.id) || []).filter(
        (e) => e.kind === 'IMPORTS' || e.kind === 'DYNAMIC_IMPORTS' || e.kind === 'RE_EXPORTS'
      );
      if (incomingRuntime.length === 0) {
        addDiag(
          'WARN',
          'UNWIRED_SERVER_MODULE',
          a.id,
          `Server ${a.layer} module has 0 incoming imports (not wired into app.ts/index.ts).`,
          'Import and register this route/WS/middleware module in apps/server/src/index.ts or apps/server/src/app.ts.'
        );
      }
    }
  }

  // 7. Layer B Contracts Overlay Freshness Validation (anti-staleness in BOTH directions!)
  if (contracts) {
    const flows = Array.isArray(contracts.flows) ? contracts.flows : [];
    for (const flow of flows) {
      const steps = Array.isArray(flow.steps) ? flow.steps : [];
      for (const step of steps) {
        const targetId = step.route ? `route:${step.route}` : step.module;
        if (step.status === 'planned') {
          const existsNow =
            (step.route && nodesMap.get(`route:${step.route}`)?.registered === true) ||
            (step.module &&
              nodesMap.has(step.module) &&
              (!step.symbol || nodesMap.get(step.module)?.exports?.some((ex) => ex.name === step.symbol)));
          if (existsNow && targetId) {
            addDiag(
              'INFO',
              'CONTRACT_READY_TO_ACTIVATE',
              targetId,
              `Planned flow step in "${flow.id}" now exists in the codebase.`,
              'Flip status from "planned" to "active" in docs/knowledge-graph/contracts.json so drift checks guard it.'
            );
          }
          continue;
        }
        if (step.module && !nodesMap.has(step.module)) {
          addDiag(
            'ERROR',
            'STALE_CONTRACT_ANCHOR',
            step.module,
            `Contract flow "${flow.id}" references missing module "${step.module}".`,
            'Update docs/knowledge-graph/contracts.json after renaming/deleting the module, or mark the step status="planned".'
          );
        } else if (step.module && step.symbol) {
          const mod = nodesMap.get(step.module);
          const hasSym = mod?.exports?.some((ex) => ex.name === step.symbol);
          if (!hasSym) {
            addDiag(
              'ERROR',
              'STALE_CONTRACT_ANCHOR',
              step.module,
              `Contract flow "${flow.id}" references missing exported symbol "${step.symbol}" in ${step.module}.`,
              'Update symbol name in docs/knowledge-graph/contracts.json or restore the export.'
            );
          }
        }
        if (step.route && nodesMap.get(`route:${step.route}`)?.registered !== true) {
          addDiag(
            'ERROR',
            'STALE_CONTRACT_ANCHOR',
            `route:${step.route}`,
            `Contract flow "${flow.id}" references unregistered route "${step.route}".`,
            'Wire the route or update docs/knowledge-graph/contracts.json.'
          );
        }
      }
    }
    const invariants = Array.isArray(contracts.invariants) ? contracts.invariants : [];
    for (const inv of invariants) {
      if (inv.status === 'planned') {
        const anchors = inv.anchors || [];
        if (anchors.length > 0 && anchors.every((a) => nodesMap.has(a))) {
          addDiag(
            'INFO',
            'CONTRACT_READY_TO_ACTIVATE',
            anchors[0],
            `Planned invariant "${inv.id}" has all anchor nodes present in the codebase.`,
            'Flip status from "planned" to "active" in docs/knowledge-graph/contracts.json.'
          );
        }
        continue;
      }
      for (const anchor of inv.anchors || []) {
        if (!nodesMap.has(anchor)) {
          addDiag(
            'ERROR',
            'STALE_CONTRACT_ANCHOR',
            anchor,
            `Contract invariant "${inv.id}" references missing node "${anchor}".`,
            'Update docs/knowledge-graph/contracts.json anchors to match current modules/routes.'
          );
        }
      }
    }
  }

  // 8. High-centrality security/core nodes with zero test coverage (INFO signal)
  const criticalLayers = new Set(['server-security', 'server-bootstrap', 'server-route', 'server-ws']);
  for (const a of analyses) {
    if (!criticalLayers.has(a.layer)) continue;
    const tests = testIncomingByNode.get(a.id) || [];
    if (tests.length === 0) {
      addDiag(
        'INFO',
        'UNTESTED_CRITICAL_NODE',
        a.id,
        `Security/core node (${a.layer}) has 0 incoming TESTS edges.`,
        'Consult .agents/skills/test-audit/SKILL.md and add high-signal boundary tests for real invariants.'
      );
    }
  }

  const sevOrder = { ERROR: 0, WARN: 1, INFO: 2 };
  diags.sort(
    (a, b) =>
      sevOrder[a.severity] - sevOrder[b.severity] ||
      a.code.localeCompare(b.code) ||
      a.nodeId.localeCompare(b.nodeId)
  );
  return diags;
}

// ---------------------------------------------------------------------------
// Impact / Blast Radius Analysis (Symbol-Aware Barrel Traversal + TDAD Tests)
// ---------------------------------------------------------------------------

function resolveTarget(graph, query) {
  const q = query.trim();
  const exact = graph.nodes.find((n) => n.id === q);
  if (exact) return { node: exact, matchedSymbol: null, alternateMatches: [] };

  // Match route without `route:` prefix
  if (q.startsWith('/')) {
    const routeMatches = graph.nodes.filter((n) => n.kind === 'endpoint' && n.path === q);
    if (routeMatches.length > 0) {
      return {
        node: routeMatches[0],
        matchedSymbol: null,
        alternateMatches: routeMatches.slice(1).map((n) => n.id),
      };
    }
  }
  const routeExact = graph.nodes.find((n) => n.kind === 'endpoint' && n.id === `route:${q}`);
  if (routeExact) return { node: routeExact, matchedSymbol: null, alternateMatches: [] };

  // Match env var without `env:` prefix
  const envExact = graph.nodes.find((n) => n.kind === 'env_var' && n.name === q);
  if (envExact) return { node: envExact, matchedSymbol: null, alternateMatches: [] };

  // Match exported symbol name across modules (prefer non-barrel defining module)
  const symbolMatches = graph.nodes.filter(
    (n) => n.kind === 'module' && n.exports.some((e) => e.name === q && e.kind !== 're-export')
  );
  if (symbolMatches.length > 0) {
    return {
      node: symbolMatches[0],
      matchedSymbol: q,
      alternateMatches: symbolMatches.slice(1).map((n) => n.id),
    };
  }

  // Match path suffix / substring
  const suffixMatches = graph.nodes.filter(
    (n) => n.id.endsWith(`/${q}`) || n.id.endsWith(q)
  );
  if (suffixMatches.length > 0) {
    return {
      node: suffixMatches[0],
      matchedSymbol: null,
      alternateMatches: suffixMatches.slice(1).map((n) => n.id),
    };
  }
  const subMatches = graph.nodes.filter((n) => n.id.toLowerCase().includes(q.toLowerCase()));
  if (subMatches.length > 0) {
    return {
      node: subMatches[0],
      matchedSymbol: null,
      alternateMatches: subMatches.slice(1).map((n) => n.id),
    };
  }
  return null;
}

function computeImpact(graph, targetQuery, maxDepth = 4, contracts = null) {
  const resolved = resolveTarget(graph, targetQuery);
  if (!resolved) {
    return { error: `No node or exported symbol matched "${targetQuery}".` };
  }

  const targetNode = resolved.node;
  const targetSymbol = resolved.matchedSymbol;
  const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));

  // Build reverse adjacency for impact propagation
  const revAdj = new Map();
  for (const e of graph.edges) {
    // Forward edges where changing `to` impacts `from`
    if (
      ['IMPORTS', 'IMPORTS_TYPE', 'RE_EXPORTS', 'DYNAMIC_IMPORTS', 'CALLS_ROUTE', 'CONNECTS_WS', 'READS_ENV', 'LOADS_ASSET', 'TESTS'].includes(
        e.kind
      )
    ) {
      if (!revAdj.has(e.to)) revAdj.set(e.to, []);
      revAdj.get(e.to).push({ next: e.from, edge: e });
    }
    // Changing a server module that registers a route impacts that route (and its callers!)
    if (e.kind === 'REGISTERS_ROUTE' || e.kind === 'HANDLES_WS') {
      if (!revAdj.has(e.from)) revAdj.set(e.from, []);
      revAdj.get(e.from).push({ next: e.to, edge: e });
    }
  }

  // Track which symbols of targetNode matter when crossing a barrel (`index.ts`)
  const targetExportSet = new Set(
    targetSymbol
      ? [targetSymbol]
      : (targetNode.exports || []).map((e) => e.name)
  );

  const visited = new Map(); // nodeId -> { depth, via, edgeKind }
  visited.set(targetNode.id, { depth: 0, via: null, edgeKind: 'TARGET' });
  const queue = [{ id: targetNode.id, depth: 0, fromBarrelOrigin: targetNode.id }];
  let truncatedAtDepth = null;

  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur.depth >= maxDepth) {
      const remaining = (revAdj.get(cur.id) || []).some(({ next }) => !visited.has(next));
      if (remaining) truncatedAtDepth = maxDepth;
      continue;
    }
    const neighbors = revAdj.get(cur.id) || [];
    for (const { next, edge } of neighbors) {
      // Symbol-aware barrel filter: if `cur.id` is a barrel that re-exports targetNode,
      // skip raw `TESTS` shortcut edges (IMPORTS already carries exact symbol names!) and
      // only propagate to consumers that import at least one symbol originating from targetNode.
      const barrelMap = graph.barrelOrigins?.[cur.id];
      if (barrelMap && cur.id !== targetNode.id) {
        if (edge.kind === 'TESTS') continue;
        if (
          (edge.kind === 'IMPORTS' || edge.kind === 'IMPORTS_TYPE') &&
          Array.isArray(edge.symbols) &&
          edge.symbols.length > 0 &&
          !edge.symbols.includes('*') &&
          !edge.symbols.includes('*side-effect*')
        ) {
          const relevant = edge.symbols.some((sym) => {
            const origin = barrelMap[sym];
            if (targetSymbol) return sym === targetSymbol;
            return origin === targetNode.id || targetExportSet.has(sym);
          });
          if (!relevant) continue;
        }
      }

      // If starting at a specific symbol on targetNode, filter direct symbol importers too
      if (
        targetSymbol &&
        cur.id === targetNode.id &&
        (edge.kind === 'IMPORTS' || edge.kind === 'IMPORTS_TYPE') &&
        Array.isArray(edge.symbols) &&
        !edge.symbols.includes('*') &&
        !edge.symbols.includes(targetSymbol)
      ) {
        continue;
      }

      const nextDepth = cur.depth + 1;
      if (!visited.has(next) || visited.get(next).depth > nextDepth) {
        visited.set(next, { depth: nextDepth, via: cur.id, edgeKind: edge.kind });
        queue.push({ id: next, depth: nextDepth, fromBarrelOrigin: cur.fromBarrelOrigin });
      }
    }
  }

  const byDepth = {};
  const impactedTests = new Set();
  const impactedRoutes = new Set();
  const impactedNodes = [];

  for (const [id, info] of visited.entries()) {
    if (info.depth === 0) continue;
    const node = nodesById.get(id);
    if (!node) continue;
    const bucket = String(info.depth);
    if (!byDepth[bucket]) byDepth[bucket] = [];
    byDepth[bucket].push({ id, kind: node.kind, layer: node.layer || node.kind, edgeKind: info.edgeKind, via: info.via });
    impactedNodes.push(id);
    if (node.layer === 'test') impactedTests.add(id);
    if (node.kind === 'endpoint') impactedRoutes.add(id);
  }
  for (const k of Object.keys(byDepth)) {
    byDepth[k].sort((a, b) => a.id.localeCompare(b.id));
  }

  // Affected contracts/flows
  const affectedFlows = [];
  const affectedInvariants = [];
  const affectedSet = new Set([targetNode.id, ...impactedNodes]);
  if (contracts) {
    for (const flow of contracts.flows || []) {
      const matched = (flow.steps || []).some(
        (s) =>
          (s.module && affectedSet.has(s.module)) ||
          (s.route && affectedSet.has(`route:${s.route}`))
      );
      if (matched) affectedFlows.push({ id: flow.id, name: flow.name });
    }
    for (const inv of contracts.invariants || []) {
      const matched = (inv.anchors || []).some((a) => affectedSet.has(a));
      if (matched) affectedInvariants.push({ id: inv.id, rule: inv.rule });
    }
  }

  // Risk tier calculation
  let riskScore = impactedNodes.length;
  if (['shared-contract', 'server-security', 'server-bootstrap'].includes(targetNode.layer)) {
    riskScore += 8;
  }
  if (targetNode.layer === 'web-hot-path' || targetNode.kind === 'endpoint' || targetNode.kind === 'env_var') {
    riskScore += 5;
  }
  if (affectedInvariants.length > 0) riskScore += 4;
  const riskTier =
    riskScore >= 12 ? 'CRITICAL' : riskScore >= 7 ? 'HIGH' : riskScore >= 3 ? 'MEDIUM' : 'LOW';

  const testFiles = [...impactedTests].sort();
  const vitestTests = testFiles.filter((f) => !f.startsWith('tests/e2e/'));
  const e2eTests = testFiles.filter((f) => f.startsWith('tests/e2e/'));

  return {
    target: targetNode.id,
    matchedSymbol: targetSymbol,
    alternateMatches: resolved.alternateMatches || [],
    targetLayer: targetNode.layer || targetNode.kind,
    riskTier,
    totalImpacted: impactedNodes.length,
    truncatedAtDepth,
    byDepth,
    impactedRoutes: [...impactedRoutes].sort(),
    affectedFlows,
    affectedInvariants,
    targetedTests: {
      vitest: vitestTests,
      playwright: e2eTests,
      suggestedCommand:
        vitestTests.length > 0
          ? `npx vitest run ${vitestTests.join(' ')}`
          : 'npm run typecheck && npm run lint',
    },
  };
}

// ---------------------------------------------------------------------------
// Multi-Hop Trace & Neighborhood (LocAgent-style)
// ---------------------------------------------------------------------------

function computeTrace(graph, fromQuery, toQuery = null) {
  const fromRes = resolveTarget(graph, fromQuery);
  if (!fromRes) return { error: `Could not resolve start node "${fromQuery}".` };

  const fromId = fromRes.node.id;
  if (!toQuery) {
    const outgoing = graph.edges
      .filter((e) => e.from === fromId)
      .map((e) => ({ kind: e.kind, to: e.to, symbols: e.symbols, line: e.line }));
    const incoming = graph.edges
      .filter((e) => e.to === fromId)
      .map((e) => ({ kind: e.kind, from: e.from, symbols: e.symbols, line: e.line }));
    return {
      mode: 'neighborhood',
      node: fromRes.node,
      outgoing,
      incoming,
    };
  }

  const toRes = resolveTarget(graph, toQuery);
  if (!toRes) return { error: `Could not resolve end node "${toQuery}".` };
  const toId = toRes.node.id;

  // Undirected causal traversal across structural + cross-boundary edges
  const adj = new Map();
  const pushAdj = (u, v, edge, dir) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u).push({ next: v, edge, dir });
  };
  for (const e of graph.edges) {
    pushAdj(e.from, e.to, e, '->');
    // Allow crossing shared boundary nodes (routes, ws, env, tables, assets) in reverse
    if (['REGISTERS_ROUTE', 'CALLS_ROUTE', 'HANDLES_WS', 'CONNECTS_WS', 'READS_ENV', 'TOUCHES_TABLE', 'RE_EXPORTS'].includes(e.kind)) {
      pushAdj(e.to, e.from, e, '<-');
    }
  }

  const prev = new Map();
  const visited = new Set([fromId]);
  const queue = [fromId];
  let found = false;

  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur === toId) {
      found = true;
      break;
    }
    for (const step of adj.get(cur) || []) {
      if (!visited.has(step.next)) {
        visited.add(step.next);
        prev.set(step.next, { from: cur, edge: step.edge, dir: step.dir });
        queue.push(step.next);
      }
    }
  }

  if (!found) {
    return {
      mode: 'path',
      from: fromId,
      to: toId,
      connected: false,
      hops: [],
    };
  }

  const hops = [];
  let cur = toId;
  while (cur !== fromId) {
    const step = prev.get(cur);
    hops.unshift({
      from: step.from,
      dir: step.dir,
      edgeKind: step.edge.kind,
      to: cur,
      symbols: step.edge.symbols,
    });
    cur = step.from;
  }

  return {
    mode: 'path',
    from: fromId,
    to: toId,
    connected: true,
    hopCount: hops.length,
    hops,
  };
}

// ---------------------------------------------------------------------------
// Query Helpers
// ---------------------------------------------------------------------------

function runQuery(graph, topic) {
  const t = topic.toLowerCase();
  if (t === 'routes' || t === 'endpoints') {
    return graph.nodes
      .filter((n) => n.kind === 'endpoint')
      .map((n) => ({
        id: n.id,
        registered: n.registered,
        registeredBy: graph.edges.filter((e) => e.to === n.id && e.kind === 'REGISTERS_ROUTE').map((e) => e.from),
        calledBy: graph.edges.filter((e) => e.to === n.id && e.kind === 'CALLS_ROUTE').map((e) => e.from),
      }));
  }
  if (t === 'ws' || t === 'websockets') {
    return graph.nodes
      .filter((n) => n.kind === 'ws_channel')
      .map((n) => ({
        channel: n.channel,
        handledBy: graph.edges.filter((e) => e.to === n.id && e.kind === 'HANDLES_WS').map((e) => e.from),
        connectedBy: graph.edges.filter((e) => e.to === n.id && e.kind === 'CONNECTS_WS').map((e) => e.from),
      }));
  }
  if (t === 'env') {
    return graph.nodes
      .filter((n) => n.kind === 'env_var')
      .map((n) => ({
        name: n.name,
        classification: n.classification,
        readBy: graph.edges.filter((e) => e.to === n.id && e.kind === 'READS_ENV').map((e) => e.from),
      }));
  }
  if (t === 'partners') {
    return graph.nodes
      .filter((n) => n.kind === 'partner')
      .map((n) => ({
        name: n.name,
        details: n.details || [],
        calledBy: [...new Set(graph.edges.filter((e) => e.to === n.id && e.kind === 'CALLS_PARTNER').map((e) => e.from))],
      }));
  }
  if (t === 'tables' || t === 'db') {
    return graph.nodes
      .filter((n) => n.kind === 'db_table')
      .map((n) => ({
        table: n.name,
        touchedBy: graph.edges
          .filter((e) => e.to === n.id && e.kind === 'TOUCHES_TABLE')
          .map((e) => `${e.from} (${e.op})`),
      }));
  }
  if (t === 'assets') {
    return graph.nodes
      .filter((n) => n.kind === 'asset')
      .map((n) => ({
        path: n.path,
        exists: n.exists,
        loadedBy: graph.edges.filter((e) => e.to === n.id && e.kind === 'LOADS_ASSET').map((e) => e.from),
      }));
  }
  if (t === 'hubs') {
    const fanIn = new Map();
    const fanOut = new Map();
    for (const e of graph.edges) {
      if (['IMPORTS', 'IMPORTS_TYPE', 'RE_EXPORTS', 'DYNAMIC_IMPORTS'].includes(e.kind)) {
        fanIn.set(e.to, (fanIn.get(e.to) || 0) + 1);
        fanOut.set(e.from, (fanOut.get(e.from) || 0) + 1);
      }
    }
    return graph.nodes
      .filter((n) => n.kind === 'module')
      .map((n) => ({
        id: n.id,
        layer: n.layer,
        fanIn: fanIn.get(n.id) || 0,
        fanOut: fanOut.get(n.id) || 0,
        exports: n.exports.length,
      }))
      .sort((a, b) => b.fanIn - a.fanIn || b.fanOut - a.fanOut || a.id.localeCompare(b.id))
      .slice(0, 15);
  }
  if (t === 'orphans') {
    const incoming = new Set(
      graph.edges
        .filter((e) => ['IMPORTS', 'IMPORTS_TYPE', 'RE_EXPORTS', 'DYNAMIC_IMPORTS'].includes(e.kind))
        .map((e) => e.to)
    );
    return graph.nodes
      .filter((n) => n.kind === 'module' && !n.isEntrypoint && !incoming.has(n.id))
      .map((n) => ({ id: n.id, layer: n.layer, exports: n.exports.length }));
  }
  if (t === 'layers') {
    const groups = {};
    for (const n of graph.nodes) {
      if (n.kind !== 'module') continue;
      if (!groups[n.layer]) groups[n.layer] = [];
      groups[n.layer].push(n.id);
    }
    return groups;
  }

  // Fuzzy search across node IDs and exported symbols
  return graph.nodes
    .filter(
      (n) =>
        n.id.toLowerCase().includes(t) ||
        (n.exports && n.exports.some((ex) => ex.name.toLowerCase().includes(t)))
    )
    .map((n) => ({
      id: n.id,
      kind: n.kind,
      layer: n.layer,
      matchingExports: (n.exports || [])
        .filter((ex) => ex.name.toLowerCase().includes(t))
        .map((ex) => `${ex.kind} ${ex.name}`),
    }));
}

// ---------------------------------------------------------------------------
// Structural Diff vs Committed graph.json
// ---------------------------------------------------------------------------

function computeStructuralDiff(repoRoot, liveGraph, contracts) {
  const committedPath = path.join(repoRoot, DEFAULT_OUT_REL, 'graph.json');
  const committed = readJsonIfExists(committedPath);
  if (!committed) {
    return {
      hasCommittedBaseline: false,
      stale: true,
      message: 'No committed docs/knowledge-graph/graph.json found yet. Run `kg.mjs build`.',
    };
  }

  const oldMods = new Map(
    (committed.nodes || []).filter((n) => n.kind === 'module').map((n) => [n.id, n])
  );
  const newMods = new Map(
    liveGraph.nodes.filter((n) => n.kind === 'module').map((n) => [n.id, n])
  );

  const addedModules = [];
  const modifiedModules = [];
  const removedModules = [];

  for (const [id, mod] of newMods.entries()) {
    if (!oldMods.has(id)) addedModules.push(id);
    else if (oldMods.get(id).sha256 !== mod.sha256) modifiedModules.push(id);
  }
  for (const id of oldMods.keys()) {
    if (!newMods.has(id)) removedModules.push(id);
  }

  const edgeKey = (e) => `${e.from}|${e.kind}|${e.to}`;
  const oldEdgeSet = new Set((committed.edges || []).map(edgeKey));
  const newEdgeSet = new Set(liveGraph.edges.map(edgeKey));
  const addedEdges = [...newEdgeSet].filter((k) => !oldEdgeSet.has(k)).sort();
  const removedEdges = [...oldEdgeSet].filter((k) => !newEdgeSet.has(k)).sort();

  const diagKey = (d) => `${d.severity}|${d.code}|${d.nodeId}|${d.message}`;
  const oldDiagSet = new Set((committed.diagnostics || []).map(diagKey));
  const newDiagSet = new Set(liveGraph.diagnostics.map(diagKey));
  const newDiagnostics = liveGraph.diagnostics.filter((d) => !oldDiagSet.has(diagKey(d)));
  const resolvedDiagnostics = (committed.diagnostics || []).filter(
    (d) => !newDiagSet.has(diagKey(d))
  );

  const touched = [...addedModules, ...modifiedModules].sort();
  const combinedTests = new Set();
  for (const modId of touched) {
    const imp = computeImpact(liveGraph, modId, 3, contracts);
    for (const t of imp.targetedTests?.vitest || []) combinedTests.add(t);
  }

  return {
    hasCommittedBaseline: true,
    stale: committed.graphDigest !== liveGraph.graphDigest,
    committedDigest: committed.graphDigest,
    liveDigest: liveGraph.graphDigest,
    addedModules: addedModules.sort(),
    modifiedModules: modifiedModules.sort(),
    removedModules: removedModules.sort(),
    addedEdgeCount: addedEdges.length,
    removedEdgeCount: removedEdges.length,
    newDiagnostics,
    resolvedDiagnostics,
    suggestedTests: [...combinedTests].sort(),
  };
}

// ---------------------------------------------------------------------------
// Living Human + Agent Markdown Map Generator (docs/knowledge-graph/MAP.md)
// ---------------------------------------------------------------------------

function generateMapMarkdown(graph, contracts) {
  const lines = [];
  lines.push('# Fingertip — Living Code Knowledge Graph');
  lines.push('');
  lines.push(
    '> Auto-generated deterministically by `.agents/skills/knowledge-graph/scripts/kg.mjs build`. Do not edit by hand — edit `docs/knowledge-graph/contracts.json` for semantic flows/invariants and re-run `kg.mjs build`.'
  );
  lines.push('');
  lines.push(
    `- **Graph Digest:** \`${graph.graphDigest}\` (schema \`${graph.schemaVersion}\`)`
  );
  lines.push(
    `- **Nodes:** ${graph.counts.modules} modules · ${graph.counts.endpoints} HTTP endpoints · ${graph.counts.wsChannels} WS channels · ${graph.counts.envVars} env vars · ${graph.counts.partners} partners · ${graph.counts.dbTables} DB tables · ${graph.counts.assets} static assets`
  );
  lines.push(
    `- **Edges:** ${graph.counts.edges} total · **Diagnostics:** ${graph.counts.errors} errors, ${graph.counts.warnings} warnings`
  );
  lines.push('');

  // Layer-to-layer Mermaid diagram
  lines.push('## 1. Live Dependency Topology');
  lines.push('');
  lines.push('```mermaid');
  lines.push('flowchart LR');
  const layerCounts = new Map();
  for (const n of graph.nodes) {
    if (n.kind === 'module') {
      layerCounts.set(n.layer, (layerCounts.get(n.layer) || 0) + 1);
    }
  }
  const layerIds = [...layerCounts.keys()].sort();
  const safeId = (s) => s.replace(/[^a-zA-Z0-9_]/g, '_');
  for (const layer of layerIds) {
    lines.push(`  L_${safeId(layer)}["${layer} (${layerCounts.get(layer)})"]`);
  }
  const hasEndpoints = graph.counts.endpoints > 0;
  const hasWs = graph.counts.wsChannels > 0;
  const hasPartners = graph.counts.partners > 0;
  const hasTables = graph.counts.dbTables > 0;
  if (hasEndpoints) lines.push(`  X_http["HTTP Endpoints (${graph.counts.endpoints})"]`);
  if (hasWs) lines.push(`  X_ws["WebSocket Channels (${graph.counts.wsChannels})"]`);
  if (hasPartners) lines.push(`  X_partners["External Partners (${graph.counts.partners})"]`);
  if (hasTables) lines.push(`  X_db["SQLite Tables (${graph.counts.dbTables})"]`);

  const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
  const layerEdgeSet = new Set();
  for (const e of graph.edges) {
    const fromN = nodesById.get(e.from);
    const toN = nodesById.get(e.to);
    if (!fromN || !toN) continue;
    if (fromN.kind === 'module' && toN.kind === 'module' && fromN.layer !== toN.layer) {
      if (['IMPORTS', 'IMPORTS_TYPE', 'DYNAMIC_IMPORTS', 'RE_EXPORTS'].includes(e.kind)) {
        layerEdgeSet.add(`  L_${safeId(fromN.layer)} --> L_${safeId(toN.layer)}`);
      }
    } else if (e.kind === 'REGISTERS_ROUTE') {
      layerEdgeSet.add(`  L_${safeId(fromN.layer)} -->|registers| X_http`);
    } else if (e.kind === 'CALLS_ROUTE') {
      layerEdgeSet.add(`  L_${safeId(fromN.layer)} -->|calls| X_http`);
    } else if (e.kind === 'HANDLES_WS' || e.kind === 'CONNECTS_WS') {
      layerEdgeSet.add(`  L_${safeId(fromN.layer)} -->|ws| X_ws`);
    } else if (e.kind === 'CALLS_PARTNER') {
      layerEdgeSet.add(`  L_${safeId(fromN.layer)} --> X_partners`);
    } else if (e.kind === 'TOUCHES_TABLE') {
      layerEdgeSet.add(`  L_${safeId(fromN.layer)} --> X_db`);
    }
  }
  for (const edgeLine of [...layerEdgeSet].sort()) {
    lines.push(edgeLine);
  }
  lines.push('```');
  lines.push('');

  // Module Inventory
  lines.push('## 2. Module Inventory');
  lines.push('');
  lines.push('| Module | Layer | LOC | Exports | Fan-In | Fan-Out | Tests |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: |');
  const fanIn = new Map();
  const fanOut = new Map();
  const testCnt = new Map();
  for (const e of graph.edges) {
    if (['IMPORTS', 'IMPORTS_TYPE', 'RE_EXPORTS', 'DYNAMIC_IMPORTS'].includes(e.kind)) {
      fanIn.set(e.to, (fanIn.get(e.to) || 0) + 1);
      fanOut.set(e.from, (fanOut.get(e.from) || 0) + 1);
    }
    if (e.kind === 'TESTS') {
      testCnt.set(e.to, (testCnt.get(e.to) || 0) + 1);
    }
  }
  for (const n of graph.nodes.filter((x) => x.kind === 'module')) {
    lines.push(
      `| \`${n.id}\` | \`${n.layer}\` | ${n.loc} | ${n.exports.length} | ${fanIn.get(n.id) || 0} | ${fanOut.get(n.id) || 0} | ${testCnt.get(n.id) || 0} |`
    );
  }
  lines.push('');

  // Cross-Boundary Contracts
  lines.push('## 3. Cross-Boundary Surface');
  lines.push('');

  const routes = runQuery(graph, 'routes');
  lines.push('### HTTP Endpoints');
  if (routes.length === 0) {
    lines.push('_None detected yet._');
  } else {
    lines.push('| Endpoint | Registered By | Called By |');
    lines.push('| --- | --- | --- |');
    for (const r of routes) {
      const reg = r.registeredBy.length ? r.registeredBy.map((x) => `\`${x}\``).join(', ') : '**MISSING**';
      const call = r.calledBy.length ? r.calledBy.map((x) => `\`${x}\``).join(', ') : '_none_';
      lines.push(`| \`${r.id.replace(/^route:/, '')}\` | ${reg} | ${call} |`);
    }
  }
  lines.push('');

  const envVars = runQuery(graph, 'env');
  lines.push('### Environment Variables');
  if (envVars.length === 0) {
    lines.push('_None detected yet._');
  } else {
    lines.push('| Variable | Boundary Class | Read By |');
    lines.push('| --- | --- | --- |');
    for (const ev of envVars) {
      lines.push(
        `| \`${ev.name}\` | \`${ev.classification}\` | ${ev.readBy.map((x) => `\`${x}\``).join(', ')} |`
      );
    }
  }
  lines.push('');

  const wsList = runQuery(graph, 'ws');
  if (wsList.length > 0) {
    lines.push('### WebSocket Channels');
    lines.push('| Channel | Handled By | Connected By |');
    lines.push('| --- | --- | --- |');
    for (const w of wsList) {
      lines.push(
        `| \`${w.channel}\` | ${w.handledBy.map((x) => `\`${x}\``).join(', ') || '_none_'} | ${w.connectedBy.map((x) => `\`${x}\``).join(', ') || '_none_'} |`
      );
    }
    lines.push('');
  }

  const partners = runQuery(graph, 'partners');
  if (partners.length > 0) {
    lines.push('### External Partners & Models');
    lines.push('| Partner | Signals / Models | Modules |');
    lines.push('| --- | --- | --- |');
    for (const p of partners) {
      lines.push(
        `| \`${p.name}\` | ${p.details.map((x) => `\`${x}\``).join(', ')} | ${p.calledBy.map((x) => `\`${x}\``).join(', ')} |`
      );
    }
    lines.push('');
  }

  const tables = runQuery(graph, 'tables');
  if (tables.length > 0) {
    lines.push('### SQLite Tables');
    lines.push('| Table | Touched By |');
    lines.push('| --- | --- |');
    for (const tb of tables) {
      lines.push(`| \`${tb.table}\` | ${tb.touchedBy.map((x) => `\`${x}\``).join(', ')} |`);
    }
    lines.push('');
  }

  // Layer B Flows & Invariants
  if (contracts) {
    lines.push('## 4. End-to-End Flows & Architectural Invariants (`contracts.json`)');
    lines.push('');
    for (const flow of contracts.flows || []) {
      const stepLabels = (flow.steps || []).map((s) => {
        const tag = s.status === 'planned' ? ' _(planned)_' : '';
        const target = s.route ? `\`${s.route}\`` : `\`${s.module}${s.symbol ? `#${s.symbol}` : ''}\``;
        return `${target}${tag}`;
      });
      lines.push(`- **${flow.name}** (\`${flow.id}\`): ${stepLabels.join(' -> ')}`);
    }
    lines.push('');
    if (Array.isArray(contracts.invariants) && contracts.invariants.length > 0) {
      lines.push('| Invariant | Status | Rule |');
      lines.push('| --- | --- | --- |');
      for (const inv of contracts.invariants) {
        lines.push(`| \`${inv.id}\` | \`${inv.status || 'active'}\` | ${inv.rule} |`);
      }
      lines.push('');
    }
  }

  // Diagnostics
  lines.push('## 5. Active Diagnostics');
  lines.push('');
  if (graph.diagnostics.length === 0) {
    lines.push('All architectural, security, route, and contract-freshness checks passed with 0 findings.');
  } else {
    lines.push('| Severity | Code | Node | Message |');
    lines.push('| --- | --- | --- | --- |');
    for (const d of graph.diagnostics) {
      lines.push(`| **${d.severity}** | \`${d.code}\` | \`${d.nodeId}\` | ${d.message} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI Argument Parsing & Pretty Printing
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0] || 'help';
  const positionals = [];
  const flags = {};

  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }
  return { cmd, positionals, flags };
}

function printUsage() {
  console.log(`Usage: node .agents/skills/knowledge-graph/scripts/kg.mjs <command> [options]

Commands:
  build   [--out <dir>] [--strict] [--root <dir>]     Extract graph and write graph.json + MAP.md
  check   [--ephemeral] [--strict] [--json] [--root]  Run all architectural, route, secret & contract checks
  impact  <target> [--depth <n>] [--json] [--root]    Blast radius, risk tier, affected flows & targeted tests
  trace   <from> [to] [--json] [--root]               Multi-hop causal path or 1-hop neighborhood
  query   <topic|text> [--json] [--root]              Topics: routes, ws, env, partners, tables, assets, hubs, orphans, layers, or symbol/path text
  diff    [--json] [--root]                           Structural diff vs committed docs/knowledge-graph/graph.json`);
}

function main() {
  const { cmd, positionals, flags } = parseArgs(process.argv);
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printUsage();
    return;
  }

  const repoRoot = findRepoRoot(typeof flags.root === 'string' ? flags.root : undefined);
  const contractsPath = path.join(repoRoot, DEFAULT_OUT_REL, 'contracts.json');
  const contracts = readJsonIfExists(contractsPath);
  const graph = buildGraph(repoRoot);

  if (cmd === 'build') {
    const outRel = typeof flags.out === 'string' ? flags.out : DEFAULT_OUT_REL;
    const outDir = assertInsideRoot(repoRoot, path.join(repoRoot, outRel));
    safeMkdir(outDir);

    const graphPath = path.join(outDir, 'graph.json');
    const mapPath = path.join(outDir, 'MAP.md');
    safeWriteUtf8(graphPath, JSON.stringify(graph, null, 2) + '\n');
    safeWriteUtf8(mapPath, generateMapMarkdown(graph, contracts));

    console.log(
      `Knowledge graph built -> ${toPosix(path.relative(repoRoot, outDir))}/ (digest: ${graph.graphDigest})`
    );
    console.log(
      `  Modules: ${graph.counts.modules} | Endpoints: ${graph.counts.endpoints} | WS: ${graph.counts.wsChannels} | Env: ${graph.counts.envVars} | Partners: ${graph.counts.partners} | Edges: ${graph.counts.edges}`
    );
    console.log(
      `  Diagnostics: ${graph.counts.errors} ERROR, ${graph.counts.warnings} WARN, ${graph.diagnostics.filter((d) => d.severity === 'INFO').length} INFO`
    );
    if (flags.strict && graph.counts.errors > 0) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'check') {
    const diags = [...graph.diagnostics];
    if (!flags.ephemeral) {
      const committed = readJsonIfExists(path.join(repoRoot, DEFAULT_OUT_REL, 'graph.json'));
      if (!committed) {
        diags.push({
          severity: 'WARN',
          code: 'STALE_GRAPH_SNAPSHOT',
          nodeId: `${DEFAULT_OUT_REL}/graph.json`,
          message: 'Committed graph.json does not exist yet.',
          fixHint: 'Run `node .agents/skills/knowledge-graph/scripts/kg.mjs build` on main.',
          relatedIds: [],
        });
      } else if (committed.graphDigest !== graph.graphDigest) {
        diags.push({
          severity: 'WARN',
          code: 'STALE_GRAPH_SNAPSHOT',
          nodeId: `${DEFAULT_OUT_REL}/graph.json`,
          message: `Committed graph digest (${committed.graphDigest}) differs from live tree (${graph.graphDigest}).`,
          fixHint: 'Run `kg.mjs diff` to inspect structural changes and `kg.mjs build` to sync on main.',
          relatedIds: [],
        });
      }
    }

    if (flags.json) {
      console.log(JSON.stringify({ graphDigest: graph.graphDigest, counts: graph.counts, diagnostics: diags }, null, 2));
    } else {
      const errCount = diags.filter((d) => d.severity === 'ERROR').length;
      const warnCount = diags.filter((d) => d.severity === 'WARN').length;
      const infoCount = diags.filter((d) => d.severity === 'INFO').length;
      console.log(
        `KG Check (digest: ${graph.graphDigest}) -> ${errCount} ERROR, ${warnCount} WARN, ${infoCount} INFO`
      );
      for (const d of diags) {
        console.log(`  [${d.severity}] ${d.code} @ ${d.nodeId}: ${d.message}`);
        if (d.severity !== 'INFO') {
          console.log(`          Fix: ${d.fixHint}`);
        }
      }
    }

    const hasError = diags.some((d) => d.severity === 'ERROR');
    if (flags.strict && hasError) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'impact') {
    const target = positionals[0];
    if (!target) {
      console.error('Error: `impact` requires a <target> (file path, symbol, route, or env var).');
      process.exitCode = 2;
      return;
    }
    const maxDepth = flags.depth ? Math.max(1, Number(flags.depth) || 4) : 4;
    const result = computeImpact(graph, target, maxDepth, contracts);
    if (result.error) {
      console.error(result.error);
      process.exitCode = 1;
      return;
    }
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    console.log(
      `Blast Radius: ${result.target}${result.matchedSymbol ? `#${result.matchedSymbol}` : ''} [${result.targetLayer}]`
    );
    if (result.alternateMatches.length > 0) {
      console.log(
        `  Note: Also matched ${result.alternateMatches.slice(0, 5).join(', ')} (pass full node ID to disambiguate).`
      );
    }
    console.log(`  Risk Tier: ${result.riskTier} | Total Impacted Nodes: ${result.totalImpacted}`);
    for (const depth of Object.keys(result.byDepth).sort((a, b) => Number(a) - Number(b))) {
      console.log(`  Depth ${depth}:`);
      for (const item of result.byDepth[depth]) {
        console.log(`    - ${item.id} (${item.layer}) via ${item.edgeKind} <- ${item.via}`);
      }
    }
    if (result.truncatedAtDepth !== null) {
      console.log(
        `  (Truncated at depth ${result.truncatedAtDepth} — re-run with --depth ${result.truncatedAtDepth + 4} for full transitive graph)`
      );
    }
    if (result.affectedFlows.length > 0) {
      console.log(
        `  Affected Flows: ${result.affectedFlows.map((f) => `${f.name} (${f.id})`).join(', ')}`
      );
    }
    if (result.affectedInvariants.length > 0) {
      console.log(
        `  Affected Invariants: ${result.affectedInvariants.map((i) => i.id).join(', ')}`
      );
    }
    console.log(`  Suggested Verify: ${result.targetedTests.suggestedCommand}`);
    return;
  }

  if (cmd === 'trace') {
    const fromQ = positionals[0];
    const toQ = positionals[1] || null;
    if (!fromQ) {
      console.error('Error: `trace` requires <from> [to].');
      process.exitCode = 2;
      return;
    }
    const result = computeTrace(graph, fromQ, toQ);
    if (result.error) {
      console.error(result.error);
      process.exitCode = 1;
      return;
    }
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (result.mode === 'neighborhood') {
      console.log(`Neighborhood: ${result.node.id} (${result.node.layer || result.node.kind})`);
      console.log(`  Outgoing (${result.outgoing.length}):`);
      for (const o of result.outgoing) {
        const syms = o.symbols?.length ? ` [${o.symbols.slice(0, 6).join(', ')}${o.symbols.length > 6 ? ', ...' : ''}]` : '';
        console.log(`    --${o.kind}--> ${o.to}${syms}`);
      }
      console.log(`  Incoming (${result.incoming.length}):`);
      for (const inc of result.incoming) {
        const syms = inc.symbols?.length ? ` [${inc.symbols.slice(0, 6).join(', ')}${inc.symbols.length > 6 ? ', ...' : ''}]` : '';
        console.log(`    <--${inc.kind}-- ${inc.from}${syms}`);
      }
    } else if (!result.connected) {
      console.log(`No graph path found between ${result.from} and ${result.to}.`);
    } else {
      console.log(`Shortest Path (${result.hopCount} hops): ${result.from} -> ${result.to}`);
      for (const h of result.hops) {
        console.log(`  ${h.from} ${h.dir}[${h.edgeKind}]${h.dir} ${h.to}`);
      }
    }
    return;
  }

  if (cmd === 'query') {
    const topic = positionals[0];
    if (!topic) {
      console.error('Error: `query` requires a topic (routes|ws|env|partners|tables|assets|hubs|orphans|layers|<search>).');
      process.exitCode = 2;
      return;
    }
    const result = runQuery(graph, topic);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (cmd === 'diff') {
    const result = computeStructuralDiff(repoRoot, graph, contracts);
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (!result.hasCommittedBaseline) {
      console.log(result.message);
      return;
    }
    console.log(
      `KG Structural Diff (${result.committedDigest} -> ${result.liveDigest}): ${result.stale ? 'CHANGED' : 'IN SYNC'}`
    );
    if (result.addedModules.length) console.log(`  Added modules: ${result.addedModules.join(', ')}`);
    if (result.modifiedModules.length) console.log(`  Modified modules: ${result.modifiedModules.join(', ')}`);
    if (result.removedModules.length) console.log(`  Removed modules: ${result.removedModules.join(', ')}`);
    console.log(`  Edges: +${result.addedEdgeCount} / -${result.removedEdgeCount}`);
    if (result.newDiagnostics.length) {
      console.log(`  NEW diagnostics (${result.newDiagnostics.length}):`);
      for (const d of result.newDiagnostics) {
        console.log(`    [${d.severity}] ${d.code} @ ${d.nodeId}: ${d.message}`);
      }
    }
    if (result.resolvedDiagnostics.length) {
      console.log(`  Resolved diagnostics: ${result.resolvedDiagnostics.length}`);
    }
    if (result.suggestedTests.length) {
      console.log(`  Suggested tests: npx vitest run ${result.suggestedTests.join(' ')}`);
    }
    return;
  }

  console.error(`Unknown command: "${cmd}"`);
  printUsage();
  process.exitCode = 2;
}

main();
