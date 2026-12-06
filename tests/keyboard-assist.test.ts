import test from 'node:test';
import assert from 'node:assert/strict';
import { isTypingField, keyboardIsOpen, needsScroll, reopenKeyboard, shouldReopenKeyboard } from '../src/lib/keyboard-assist.ts';

const input = (type: string, extra: Record<string, unknown> = {}) => ({ tagName: 'INPUT', type, ...extra });

test('only fields that bring up the keyboard count', () => {
  for (const type of ['text', 'search', 'tel', 'url', 'email', 'password', 'number', '']) assert.equal(isTypingField(input(type)), true, type);
  for (const type of ['checkbox', 'radio', 'file', 'date', 'time', 'color', 'range', 'button', 'submit']) assert.equal(isTypingField(input(type)), false, type);
  assert.equal(isTypingField({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTypingField({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingField({ tagName: 'DIV' }), false);
  assert.equal(isTypingField(null), false);
  assert.equal(isTypingField(input('text', { readOnly: true })), false);
  assert.equal(isTypingField(input('text', { disabled: true })), false);
  assert.equal(isTypingField(input('text', { getAttribute: (name: string) => (name === 'inputmode' ? 'none' : null) })), false, 'a field that asks for no keyboard');
});

test('the keyboard counts as open when the visible height drops a lot', () => {
  assert.equal(keyboardIsOpen(400, 800), true);
  assert.equal(keyboardIsOpen(760, 800), false, 'an address bar sliding away is not a keyboard');
  assert.equal(keyboardIsOpen(undefined, 800), false);
  assert.equal(keyboardIsOpen(400, undefined), false);
});

test('a tap on the focused field reopens the keyboard only on a touch screen with the keyboard down', () => {
  const base = { wasFocused: true, isTyping: true, coarsePointer: true, keyboardOpen: false };
  assert.equal(shouldReopenKeyboard(base), true);
  assert.equal(shouldReopenKeyboard({ ...base, keyboardOpen: true }), false, 'the keyboard is already up');
  assert.equal(shouldReopenKeyboard({ ...base, wasFocused: false }), false, 'a first tap focuses the field the normal way');
  assert.equal(shouldReopenKeyboard({ ...base, coarsePointer: false }), false, 'a mouse does not need it');
  assert.equal(shouldReopenKeyboard({ ...base, isTyping: false }), false);
});

test('reopening blurs then focuses in the same tap and keeps the caret', () => {
  const calls: string[] = [];
  const field = {
    selectionStart: 3, selectionEnd: 5,
    blur: () => calls.push('blur'),
    focus: (options?: { preventScroll?: boolean }) => calls.push(`focus:${options?.preventScroll}`),
    setSelectionRange: (a: number, b: number) => calls.push(`select:${a}-${b}`),
  };
  reopenKeyboard(field);
  assert.deepEqual(calls, ['blur', 'focus:true', 'select:3-5']);
});

test('reopening never throws, even for a number box that has no selection', () => {
  const field = {
    get selectionStart(): number { throw new DOMException('not supported', 'InvalidStateError'); },
    get selectionEnd(): number { throw new DOMException('not supported', 'InvalidStateError'); },
    blur: () => {}, focus: () => {},
  };
  assert.doesNotThrow(() => reopenKeyboard(field as never));
  const calls: string[] = [];
  reopenKeyboard({ selectionStart: null, selectionEnd: null, blur: () => calls.push('blur'), focus: () => calls.push('focus') });
  assert.deepEqual(calls, ['blur', 'focus'], 'no selection to restore');
});

test('a field under the keyboard or above the top is scrolled into view', () => {
  const visible = { top: 0, height: 400 };
  assert.equal(needsScroll({ top: 100, bottom: 140 }, visible), false);
  assert.equal(needsScroll({ top: 380, bottom: 420 }, visible), true, 'bottom is under the keyboard');
  assert.equal(needsScroll({ top: -20, bottom: 20 }, visible), true, 'top is off the screen');
  assert.equal(needsScroll({ top: 360, bottom: 392 }, visible), true, 'too close to the edge');
  assert.equal(needsScroll({ top: 320, bottom: 360 }, { top: 50, height: 400 }), false, 'the visual viewport can be scrolled down');
});
