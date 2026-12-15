/**
 * Inside the Brand Bucket Field Android app (a WebView) three things a browser does by itself do not
 * happen: a file the page makes (challan PDF, CSV, Excel) is not downloaded, there is no share sheet,
 * and window.print() does nothing. This hands each of them to the app. A no-op in an ordinary browser.
 */
import { nativeTracker, nativeTrackerAvailable } from './native-tracker';

/** Only files the website makes itself are kept for a moment (so a link revoked right after its click can still be read). */
const FILE_TYPES = /^(application\/|text\/)/;
const MAX_BYTES = 30 * 1024 * 1024;
const KEEP_AFTER_REVOKE_MS = 60_000;

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000; // keep each call small so big files do not overflow the argument limit
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export async function nativeShareFile(file: File, title?: string): Promise<void> {
  await nativeTracker.shareFile({ name: file.name, mime: file.type || 'application/octet-stream', base64: await blobToBase64(file), title });
}

let installed = false;

export function installNativeDownloads(): void {
  if (installed || typeof window === 'undefined' || !nativeTrackerAvailable()) return;
  installed = true;
  const blobs = new Map<string, Blob>();
  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (object: Blob | MediaSource) => {
    const url = createObjectURL(object);
    if (object instanceof Blob && FILE_TYPES.test(object.type) && object.size <= MAX_BYTES) blobs.set(url, object);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revokeObjectURL(url);
    window.setTimeout(() => blobs.delete(url), KEEP_AFTER_REVOKE_MS);
  };

  const save = async (href: string, name: string) => {
    try {
      const blob = blobs.get(href) || await (await fetch(href)).blob();
      await nativeTracker.saveFile({ name: name || 'brand-bucket-file', mime: blob.type || 'application/octet-stream', base64: await blobToBase64(blob) });
    } catch { /* the app shows its own "could not be saved" message for failures it sees */ }
  };
  const isFileLink = (link: HTMLAnchorElement) => link.hasAttribute('download') && link.href.startsWith('blob:');

  // `link.click()` made in code, with or without the link being on the page.
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
    if (isFileLink(this)) { void save(this.href, this.download); return; }
    originalClick.call(this);
  };
  // A real tap on a download link.
  document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.('a[download]') as HTMLAnchorElement | null;
    if (link && isFileLink(link)) { event.preventDefault(); void save(link.href, link.download); }
  }, true);

  const originalPrint = window.print.bind(window);
  window.print = () => { void nativeTracker.printPage().catch(() => originalPrint()); };
}
