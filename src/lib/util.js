// Small helpers shared by every part of the extension.

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export function normHost(h) {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/^(\[[^\]]+\]|[^:\s]+):\d+$/, '$1')
    .replace(/\.+$/, '')
    .replace(/^www\./, '');
}

export function hostFromUrl(u) {
  try {
    return normHost(new URL(u).hostname);
  } catch {
    return '';
  }
}

// "firstName" / "first_name" / "first-name" -> "first Name" / "first name" ...
export function splitIdentifier(s) {
  return String(s ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.:\[\]\/\\()]+/g, ' ');
}

// Lower-case, separator-free text used for all matching.
export function norm(s) {
  return splitIdentifier(s)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(s, n) {
  s = String(s ?? '');
  if (n <= 0) return '';
  if (s.length <= n) return s;
  return n === 1 ? s.slice(0, 1) : s.slice(0, n - 1) + '…';
}

export function clampInt(v, min, max, fallback) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
