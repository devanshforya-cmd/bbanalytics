/**
 * Soft keyboard help for phones, mainly older Android.
 *
 * Two things go wrong there:
 *  1. A field takes focus without the keyboard (a form that opens with the cursor already in it, or the
 *     person closes the keyboard with the back button). The field still counts as focused, so tapping it
 *     again does nothing and the keyboard never comes back. A tap on a focused field now re-focuses it,
 *     which makes the keyboard open.
 *  2. The keyboard opens over the field being typed in, or the bottom bar rides up on top of it. The field
 *     is scrolled into view and the page gets a "kb-open" class so the bottom bar can step aside.
 *
 * Everything here is written to work without a visual viewport (Chrome older than 61) and never to throw.
 */

/** Input types that bring up the keyboard. Dates, files, checkboxes and the like do not. */
const TYPING_TYPES = new Set(['', 'text', 'search', 'tel', 'url', 'email', 'password', 'number']);

type FieldLike = {
  tagName?: string;
  type?: string;
  readOnly?: boolean;
  disabled?: boolean;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
};

/** Whether tapping this element is meant to open the keyboard. */
export function isTypingField(el: unknown): boolean {
  if (!el || typeof el !== 'object') return false;
  const field = el as FieldLike;
  const tag = (field.tagName || '').toUpperCase();
  if (field.disabled || field.readOnly) return false;
  if (field.getAttribute?.('inputmode') === 'none') return false;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') return TYPING_TYPES.has((field.type || '').toLowerCase());
  return field.isContentEditable === true;
}

/** The keyboard is up when the visible height has fallen well below the height with no keyboard. */
export function keyboardIsOpen(visibleHeight: number | undefined, baselineHeight: number | undefined, threshold = 120): boolean {
  if (!visibleHeight || !baselineHeight) return false;
  return baselineHeight - visibleHeight > threshold;
}

/** Whether a tap should re-focus a field: it was already focused before the tap, on a touch screen, with no keyboard showing. */
export function shouldReopenKeyboard(input: { wasFocused: boolean; isTyping: boolean; coarsePointer: boolean; keyboardOpen: boolean }): boolean {
  return input.wasFocused && input.isTyping && input.coarsePointer && !input.keyboardOpen;
}

/** Whether a field's box sits (even partly) under the keyboard or off the top of the visible area. */
export function needsScroll(box: { top: number; bottom: number }, visible: { top: number; height: number }, margin = 12): boolean {
  return box.bottom > visible.top + visible.height - margin || box.top < visible.top + margin;
}

type ViewportLike = { height: number; offsetTop: number; addEventListener: (type: string, fn: () => void) => void; removeEventListener: (type: string, fn: () => void) => void };
type FocusTarget = {
  focus: (options?: { preventScroll?: boolean }) => void;
  blur: () => void;
  selectionStart?: number | null;
  selectionEnd?: number | null;
  setSelectionRange?: (start: number, end: number) => void;
  getBoundingClientRect?: () => { top: number; bottom: number };
  scrollIntoView?: (options?: { block?: 'center' | 'nearest' }) => void;
};

/** Blurs and focuses a field in the same tap so the system shows the keyboard again, keeping the caret and selection. */
export function reopenKeyboard(field: FocusTarget): void {
  let start: number | null | undefined;
  let end: number | null | undefined;
  try { start = field.selectionStart; end = field.selectionEnd; } catch { /* number boxes have no selection */ }
  try { field.blur(); } catch { /* nothing to do */ }
  try { field.focus({ preventScroll: true }); } catch { try { field.focus(); } catch { /* gone from the page */ } }
  if (typeof start === 'number' && typeof end === 'number') {
    try { field.setSelectionRange?.(start, end); } catch { /* not every field type allows it */ }
  }
}

/** Starts the helpers. Returns a function that stops them. */
export function installKeyboardAssist(win: Window = window, doc: Document = document): () => void {
  const viewport = (win.visualViewport ?? null) as ViewportLike | null;
  const root = doc.documentElement;
  let baseline = viewport?.height ?? win.innerHeight;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;

  const typingFocused = () => isTypingField(doc.activeElement);
  const isOpen = () => (viewport ? keyboardIsOpen(viewport.height, baseline) && typingFocused() : false);

  const keepVisible = () => {
    const field = doc.activeElement as unknown as FocusTarget | null;
    if (!field || !typingFocused() || !field.getBoundingClientRect || !field.scrollIntoView) return;
    const visible = viewport ? { top: viewport.offsetTop, height: viewport.height } : { top: 0, height: win.innerHeight };
    if (needsScroll(field.getBoundingClientRect(), visible)) {
      try { field.scrollIntoView({ block: 'center' }); } catch { /* old engines take no options */ }
    }
  };

  const onViewportChange = () => {
    if (!viewport) return;
    // With no field being typed in, the full height is the baseline (this also follows a turn of the phone).
    if (!typingFocused()) baseline = viewport.height;
    root.classList.toggle('kb-open', isOpen());
    if (isOpen()) { clearTimeout(scrollTimer); scrollTimer = setTimeout(keepVisible, 120); }
  };

  const onFocusIn = () => {
    clearTimeout(scrollTimer);
    // The keyboard takes a moment to slide up; check again once it has.
    scrollTimer = setTimeout(() => { root.classList.toggle('kb-open', isOpen()); keepVisible(); }, 350);
  };
  const onFocusOut = () => { setTimeout(() => { if (!typingFocused()) { root.classList.remove('kb-open'); if (viewport) baseline = viewport.height; } }, 50); };

  // A tap focuses the field before the click arrives, so whether it was already focused has to be noted
  // when the finger goes down.
  let tapped: { field: Element; wasFocused: boolean } | null = null;
  const fieldOf = (event: Event): Element | null => {
    const target = event.target as Element | null;
    return target && target.closest ? target.closest('input, textarea, [contenteditable="true"]') : null;
  };
  const onPress = (event: Event) => {
    const field = fieldOf(event);
    if (!field) { tapped = null; return; }
    // The first of pointerdown / touchstart / mousedown to arrive sees the state before focus moves.
    if (tapped && tapped.field === field) return;
    tapped = { field, wasFocused: doc.activeElement === field };
  };
  const onClick = (event: Event) => {
    const note = tapped;
    tapped = null;
    if (!(event as MouseEvent).isTrusted) return;
    const field = fieldOf(event);
    if (!field || !note || note.field !== field) return;
    const coarse = typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches;
    if (shouldReopenKeyboard({ wasFocused: note.wasFocused, isTyping: isTypingField(field), coarsePointer: coarse, keyboardOpen: isOpen() })) {
      reopenKeyboard(field as unknown as FocusTarget);
    }
  };

  viewport?.addEventListener('resize', onViewportChange);
  win.addEventListener('orientationchange', onViewportChange);
  doc.addEventListener('focusin', onFocusIn);
  doc.addEventListener('focusout', onFocusOut);
  doc.addEventListener('pointerdown', onPress, true);
  doc.addEventListener('touchstart', onPress, true);
  doc.addEventListener('mousedown', onPress, true);
  doc.addEventListener('click', onClick, true);

  return () => {
    clearTimeout(scrollTimer);
    viewport?.removeEventListener('resize', onViewportChange);
    win.removeEventListener('orientationchange', onViewportChange);
    doc.removeEventListener('focusin', onFocusIn);
    doc.removeEventListener('focusout', onFocusOut);
    doc.removeEventListener('pointerdown', onPress, true);
    doc.removeEventListener('touchstart', onPress, true);
    doc.removeEventListener('mousedown', onPress, true);
    doc.removeEventListener('click', onClick, true);
    root.classList.remove('kb-open');
  };
}
