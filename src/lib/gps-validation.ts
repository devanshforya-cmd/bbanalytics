export interface GpsFix { lat: number; lng: number; capturedAt: string; accuracy?: number }

export function validGpsCoordinates(lat: unknown, lng: unknown): lat is number {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/** A real pinned place. (0, 0) is what older forms saved for "no pin", so it does not count. */
export function pinnedLocation(lat: unknown, lng: unknown): lat is number {
  return validGpsCoordinates(lat, lng) && !(lat === 0 && lng === 0);
}

export function freshGpsFix(fix: GpsFix | null | undefined, now = Date.now()): fix is GpsFix {
  if (!fix || !validGpsCoordinates(fix.lat, fix.lng)) return false;
  const age = now - Date.parse(fix.capturedAt);
  return Number.isFinite(age) && age >= -5000 && age <= 120000;
}

/** The device's platform, for instructions that name the right settings. */
function platform(): 'mac' | 'windows' | 'android' | 'ios' | 'other' {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Mac/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  return 'other';
}

/**
 * What to do when the browser cannot give a location. A site can be allowed in the browser and
 * still be blocked by the computer or phone itself, so both are named, with the exact place to look.
 */
export function geolocationMessage(code: number): string {
  const device = platform();
  const system = device === 'mac' ? 'On a Mac: System Settings → Privacy & Security → Location Services → turn it on, and turn it on for your browser (Edge, Chrome or Safari). Then reload this page.'
    : device === 'windows' ? 'On Windows: Settings → Privacy & security → Location → turn on Location services and "Let desktop apps access your location". Then reload this page.'
    : device === 'android' ? 'On Android: pull down the top bar and turn on Location; in Settings → Apps → your browser → Permissions, allow Location.'
    : device === 'ios' ? 'On iPhone: Settings → Privacy & Security → Location Services → turn on, then Safari Websites (or your browser) → While Using.'
    : 'Turn on Location Services on this device.';
  if (code === 1) return `Location is blocked. If the site is already allowed in the browser, the device is blocking the browser. ${system}`;
  if (code === 3) return 'Finding your location took too long. Move near a window or outdoors and try again. Keep this app open.';
  return `This device could not find its location. ${system}`;
}

export function parseNativeFix(parameters: URLSearchParams, now = Date.now()): GpsFix & { batteryLevel?: number } {
  const valid = parameters.get('valid');
  if (valid === 'false' || valid === '0') throw new Error('Invalid position.');
  const lat = Number(parameters.get('lat'));
  const lng = Number(parameters.get('lon') ?? parameters.get('lng'));
  if (!parameters.get('lat')?.trim() || !(parameters.get('lon') ?? parameters.get('lng'))?.trim() || !validGpsCoordinates(lat, lng)) throw new Error('Valid coordinates are required.');
  const value = parameters.get('timestamp');
  if (!value) throw new Error('Position timestamp is required.');
  const numeric = Number(value);
  const timestamp = Number.isFinite(numeric) ? numeric < 1e12 ? numeric * 1000 : numeric : Date.parse(value);
  if (!Number.isFinite(timestamp) || timestamp > now + 120000 || timestamp < now - 86400000) throw new Error('Position timestamp is outside the accepted window.');
  const accuracy = parameters.has('accuracy') ? Number(parameters.get('accuracy')) : undefined;
  const batteryLevel = parameters.has('batt') ? Number(parameters.get('batt')) : undefined;
  if (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000)) throw new Error('Invalid accuracy.');
  if (batteryLevel !== undefined && (!Number.isFinite(batteryLevel) || batteryLevel < 0 || batteryLevel > 100)) throw new Error('Invalid battery level.');
  return { lat, lng, capturedAt: new Date(timestamp).toISOString(), accuracy, batteryLevel };
}
