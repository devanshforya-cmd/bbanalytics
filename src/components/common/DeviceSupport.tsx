'use client';

import { useEffect } from 'react';
import { installKeyboardAssist } from '@/lib/keyboard-assist';

/**
 * Mounted once at the top of the app. Tells the start-up guard that the app has started, and turns on the
 * soft keyboard help for phones (see keyboard-assist).
 */
export default function DeviceSupport() {
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-app-ready', '1');
    document.getElementById('bb-boot-message')?.remove();
    let stop: (() => void) | undefined;
    try { stop = installKeyboardAssist(); } catch { /* the keyboard help is a nicety, never a reason to stop the app */ }
    return () => stop?.();
  }, []);
  return null;
}
