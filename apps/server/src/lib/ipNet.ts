import { isIP } from 'node:net';

export interface ParsedCidr {
  readonly family: 4 | 6;
  readonly network: bigint;
  readonly mask: bigint;
}

export function stripZone(raw: string): string {
  const t = raw.trim();
  const unwrapped = t.startsWith('[') && t.endsWith(']') ? t.slice(1, -1) : t;
  const zoneIdx = unwrapped.indexOf('%');
  return (zoneIdx >= 0 ? unwrapped.slice(0, zoneIdx) : unwrapped).toLowerCase();
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (isIP(ip) !== 4) return null;
  const [a, b, c, d, extra] = ip.split('.').map((o) => Number.parseInt(o, 10));
  if (extra !== undefined || a === undefined || b === undefined || c === undefined || d === undefined) return null;
  return [a, b, c, d].every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ? [a, b, c, d] : null;
}

function parseIpv6Groups(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const groups: number[] = [];
    for (const seg of part.split(':')) {
      if (seg.includes('.')) {
        const o = parseIpv4Octets(seg);
        if (!o) return null;
        groups.push((o[0] << 8) | o[1], (o[2] << 8) | o[3]);
      } else {
        const val = Number.parseInt(seg, 16);
        if (!Number.isInteger(val) || val < 0 || val > 0xffff) return null;
        groups.push(val);
      }
    }
    return groups;
  };
  const left = parsePart(halves.at(0) ?? '');
  const right = halves.length === 2 ? parsePart(halves.at(1) ?? '') : [];
  if (!left || !right) return null;
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    return missing < 0 ? null : [...left, ...new Array<number>(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

export function normalizeIp(raw: string): string {
  const lower = stripZone(raw);
  if (isIP(lower) !== 6) return lower;
  const g = parseIpv6Groups(lower);
  if (!g || g[0] !== 0 || g[1] !== 0 || g[2] !== 0 || g[3] !== 0 || g[4] !== 0 || g[5] !== 0xffff) return lower;
  const hi = g[6] ?? 0;
  const lo = g[7] ?? 0;
  return `${String((hi >> 8) & 0xff)}.${String(hi & 0xff)}.${String((lo >> 8) & 0xff)}.${String(lo & 0xff)}`;
}

export const parseIpv6ToBigInt = (ip: string): bigint | null =>
  parseIpv6Groups(ip)?.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n) ?? null;

function parseIpBigInt(ip: string): { family: 4 | 6; value: bigint } | null {
  const family = isIP(ip);
  if (family === 4) {
    const o = parseIpv4Octets(ip);
    return o ? { family: 4, value: (BigInt(o[0]) << 24n) | (BigInt(o[1]) << 16n) | (BigInt(o[2]) << 8n) | BigInt(o[3]) } : null;
  }
  const value = family === 6 ? parseIpv6ToBigInt(ip) : null;
  return value === null ? null : { family: 6, value };
}

const isPrivateV4 = (a: number, b: number): boolean =>
  a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
  (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);

export function isPrivateOrMetadataIp(hostname: string): boolean {
  const cleaned = stripZone(hostname);
  const family = isIP(cleaned);
  if (family === 4) {
    const o = parseIpv4Octets(cleaned);
    return o ? isPrivateV4(o[0], o[1]) : true;
  }
  if (family !== 6) return false;
  const groups = parseIpv6Groups(cleaned);
  if (!groups || groups.length !== 8) return true;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return (g6 === 0 && (g7 === 0 || g7 === 1)) || isPrivateV4((g6 >> 8) & 0xff, g6 & 0xff);
  }
  if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00) return true;
  const embeddedV4 =
    (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && ((g4 === 0 && g5 === 0xffff) || (g4 === 0xffff && g5 === 0))) ||
    (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0);
  return embeddedV4 ? isPrivateV4((g6 >> 8) & 0xff, g6 & 0xff) : false;
}

export function compileCidrs(cidrs: readonly string[]): ParsedCidr[] {
  const out: ParsedCidr[] = [];
  for (const raw of cidrs) {
    const t = raw.trim();
    const slash = t.indexOf('/');
    const parsed = parseIpBigInt(normalizeIp(slash >= 0 ? t.slice(0, slash) : t));
    if (!parsed) continue;
    const bits = parsed.family === 4 ? 32 : 128;
    const prefixStr = slash >= 0 ? t.slice(slash + 1) : '';
    if (slash >= 0 && !/^\d{1,3}$/.test(prefixStr)) continue;
    const prefix = slash >= 0 ? Number(prefixStr) : bits;
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) continue;
    const full = (1n << BigInt(bits)) - 1n;
    const mask = prefix === 0 ? 0n : (full << BigInt(bits - prefix)) & full;
    out.push({ family: parsed.family, network: parsed.value & mask, mask });
  }
  return out;
}

export function matchesCompiledCidrs(ip: string, compiled: readonly ParsedCidr[]): boolean {
  const parsed = parseIpBigInt(normalizeIp(ip));
  return parsed !== null && compiled.some((c) => c.family === parsed.family && (parsed.value & c.mask) === c.network);
}
