/**
 * Makes Tailwind v4's CSS usable on older Android phones (Chrome / WebView 85 and up).
 *
 * Tailwind v4 is written for browsers from 2023. On an older phone a browser drops any rule it
 * does not understand, and a few of the things v4 relies on are exactly that. The result is a page
 * with no padding, buttons in the wrong place, panels with no height, or no styling at all. This
 * plugin adds a fallback next to each of them. A modern browser reads the fallback first and the
 * original right after it, so nothing changes there.
 *
 *   dvh / svh / lvh units            Chrome 108   a vh line goes first (h-dvh, min-h-dvh, the body)
 *   padding/margin/inset -inline etc Chrome 87    the left/right/top/bottom version goes first
 *   translate / scale / rotate       Chrome 104   a transform version, only where they are missing
 *
 * Cascade layers (Chrome 99) and oklch colours (Chrome 111) are handled by the two @csstools
 * plugins that run before this one (see postcss.config.js).
 */

/** Split a CSS value on top level spaces, keeping anything inside brackets together. */
function splitValue(value) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of value.trim()) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (current) parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** The physical (left/right/top/bottom) version of a logical property, for a left to right page. */
function physicalVersion(prop, value) {
  const lower = prop.toLowerCase();
  const parts = splitValue(value);
  if (!parts.length) return null;
  const first = parts[0];
  const second = parts[1] ?? parts[0];
  const pair = (a, b) => [[a, first], [b, second]];
  switch (lower) {
    case 'padding-inline': return pair('padding-left', 'padding-right');
    case 'padding-block': return pair('padding-top', 'padding-bottom');
    case 'margin-inline': return pair('margin-left', 'margin-right');
    case 'margin-block': return pair('margin-top', 'margin-bottom');
    case 'inset-inline': return pair('left', 'right');
    case 'inset-block': return pair('top', 'bottom');
    case 'inset-inline-start': return [['left', value]];
    case 'inset-inline-end': return [['right', value]];
    case 'inset-block-start': return [['top', value]];
    case 'inset-block-end': return [['bottom', value]];
    case 'border-inline-width': return pair('border-left-width', 'border-right-width');
    case 'border-block-width': return pair('border-top-width', 'border-bottom-width');
    case 'border-inline-style': return pair('border-left-style', 'border-right-style');
    case 'border-block-style': return pair('border-top-style', 'border-bottom-style');
    case 'border-inline-color': return pair('border-left-color', 'border-right-color');
    case 'border-block-color': return pair('border-top-color', 'border-bottom-color');
    case 'inset': {
      const [top, right = top, bottom = top, left = right] = parts;
      return [['top', top], ['right', right], ['bottom', bottom], ['left', left]];
    }
    default: break;
  }
  // margin-block-start, padding-inline-end, border-inline-start-width and the like: one side each
  const side = /^(margin|padding)-(inline|block)-(start|end)$/.exec(lower) || /^border-(inline|block)-(start|end)-(width|style|color)$/.exec(lower);
  if (side) {
    const border = lower.startsWith('border-');
    const axis = border ? side[1] : side[2];
    const edge = border ? side[2] : side[3];
    const physical = axis === 'inline' ? (edge === 'start' ? 'left' : 'right') : (edge === 'start' ? 'top' : 'bottom');
    return [[border ? `border-${physical}-${side[3]}` : `${side[1]}-${physical}`, value]];
  }
  return null;
}

const VIEWPORT_UNITS = /(-?[\d.]+)(dvh|svh|lvh|dvw|svw|lvw)\b/g;

/** "50%" becomes "0.5". The scale() function only accepts percentages from Chrome 104. */
function percentToNumber(token) {
  const match = /^(-?[\d.]+)%$/.exec(token.trim());
  return match ? String(Math.round(parseFloat(match[1])) / 100) : token.trim();
}

/**
 * The transform version of a rule's translate / scale / rotate declarations, or null when it has none.
 * Only what the rule itself sets goes in, so nothing is picked up from a parent element.
 */
function transformFor(rule) {
  const functions = [];
  rule.each((decl) => {
    if (decl.type !== 'decl') return;
    if (decl.prop === 'translate') {
      functions.push('translate(var(--tw-translate-x,0px),var(--tw-translate-y,0px))');
    } else if (decl.prop === 'rotate') {
      functions.push(`rotate(${decl.value})`);
    } else if (decl.prop === 'scale') {
      if (/var\(--tw-scale/.test(decl.value)) {
        functions.push('scale(var(--tw-scale-x-fallback,1),var(--tw-scale-y-fallback,1))');
      } else {
        const [x, y = x] = splitValue(decl.value);
        functions.push(`scale(${percentToNumber(x)},${percentToNumber(y)})`);
      }
    }
  });
  return functions.length ? functions.join(' ') : null;
}

/** Edits one declaration. Returns the rule when it uses translate, scale or rotate. */
function patchDeclaration(decl) {
  // Tailwind keeps a scale as "90%". The scale() function only takes that from Chrome 104, so a
  // plain number is kept beside it for the fallback below.
  if (decl.prop === '--tw-scale-x' || decl.prop === '--tw-scale-y') {
    const name = decl.prop === '--tw-scale-x' ? '--tw-scale-x-fallback' : '--tw-scale-y-fallback';
    decl.cloneAfter({ prop: name, value: percentToNumber(decl.value) });
    return null;
  }
  if (decl.prop.startsWith('--')) return null;

  // 1. Viewport units that arrived in 2022
  if (VIEWPORT_UNITS.test(decl.value)) {
    VIEWPORT_UNITS.lastIndex = 0;
    const fallback = decl.value.replace(VIEWPORT_UNITS, (_all, n, unit) => `${n}${unit.slice(1)}`);
    decl.cloneBefore({ value: fallback });
  }
  VIEWPORT_UNITS.lastIndex = 0;

  // 2. Logical properties that arrived in Chrome 87
  const physical = physicalVersion(decl.prop, decl.value);
  if (physical) {
    for (const [prop, value] of physical) decl.cloneBefore({ prop, value });
  }

  // 3. Individual transform properties that arrived in Chrome 104
  if (decl.prop === 'translate' || decl.prop === 'scale' || decl.prop === 'rotate') return decl.parent;
  return null;
}

// This runs in OnceExit so it sees the stylesheet after the cascade layer plugin has rebuilt it.
module.exports = () => ({
  postcssPlugin: 'postcss-legacy-android',
  OnceExit(root) {
    const declarations = [];
    root.walkDecls((decl) => { declarations.push(decl); });
    const transformRules = new Set();
    for (const decl of declarations) {
      const rule = patchDeclaration(decl);
      if (rule) transformRules.add(rule);
    }
    for (const rule of transformRules) {
      if (!rule.parent) continue;
      const transform = transformFor(rule);
      if (!transform) continue;
      rule.after(`@supports not (translate:1px){${rule.selector}{transform:${transform}}}`);
    }
  },
});

module.exports.postcss = true;
