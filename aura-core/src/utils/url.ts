/**
 * Normalize a URL: lowercase host, remove tracking params, trailing slash,
 * default ports and fragments. Used for stable de-duplication hashing.
 */
export function normalizeUrl(input: string): string {
  try {
    const u = new URL(input.trim());
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) {
      u.port = '';
    }
    const trackingPrefixes = ['utm_', 'fbclid', 'gclid', 'ref', 'ref_src', 'igshid'];
    const params = Array.from(u.searchParams.keys());
    for (const key of params) {
      if (trackingPrefixes.some((p) => key.toLowerCase().startsWith(p))) {
        u.searchParams.delete(key);
      }
    }
    if (u.pathname.endsWith('/') && u.pathname !== '/') {
      u.pathname = u.pathname.replace(/\/+$/, '');
    }
    return u.toString();
  } catch {
    return input.trim();
  }
}

export function isValidHttpUrl(input: string): boolean {
  try {
    const u = new URL(input);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
