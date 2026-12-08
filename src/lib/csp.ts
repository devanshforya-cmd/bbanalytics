// The Content-Security-Policy for pages. Every page gets its own one-time code (the nonce); only
// scripts and style blocks carrying it run, so a script slipped into a page by an attacker is ignored.
// Style *attributes* (style="...") stay allowed: React and the map library set them everywhere.

/** Map pictures come from these two servers; everything else is this site, inline pictures, or photos taken on the phone. */
const MAP_TILE_SERVERS = ['https://tile.openstreetmap.org', 'https://server.arcgisonline.com'];

function appOrigin(): string | null {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_APP_URL || '');
    return url.protocol === 'https:' ? url.origin : null;
  } catch { return null; }
}

export function buildContentSecurityPolicy(nonce: string, development = false): string {
  const imageSources = ["'self'", 'data:', 'blob:', ...MAP_TILE_SERVERS, ...(appOrigin() ? [appOrigin() as string] : [])];
  return [
    "default-src 'self'",
    // The development server needs eval and inline code for hot reloading; production never does.
    development
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    development
      ? "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com"
      : `style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com`,
    "style-src-attr 'unsafe-inline'",
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src ${imageSources.join(' ')}`,
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** A fresh unguessable value for each page load. */
export function createNonce(): string {
  return btoa(crypto.randomUUID());
}
