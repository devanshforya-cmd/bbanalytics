/**
 * Easy-to-say passwords for new accounts: three plain words and a number, like Mango-River-Tiger-482.
 * Easy to read out, type on a phone and remember, and always long enough (18+ characters). The words and
 * the number come from the browser's secure random source, never Math.random.
 */
const WORDS = [
  'acorn', 'amber', 'anchor', 'apple', 'april', 'arrow', 'aster', 'autumn', 'badge', 'baker', 'bamboo', 'banana',
  'basil', 'beacon', 'berry', 'birch', 'bloom', 'boat', 'bonus', 'brave', 'breeze', 'bridge', 'bright', 'brook',
  'bubble', 'cabin', 'cactus', 'calm', 'camel', 'candle', 'canoe', 'canyon', 'carpet', 'castle', 'cedar', 'cherry',
  'chess', 'cider', 'cinder', 'circle', 'citrus', 'clever', 'cliff', 'clover', 'cobalt', 'cocoa', 'comet', 'copper',
  'coral', 'cosy', 'cotton', 'cousin', 'crane', 'creek', 'crimson', 'crystal', 'daisy', 'dancer', 'daring', 'delta',
  'desert', 'diary', 'dolphin', 'donut', 'dune', 'dusty', 'eager', 'eagle', 'ember', 'engine', 'fabric', 'falcon',
  'fancy', 'feather', 'fiddle', 'field', 'finch', 'flame', 'flint', 'flute', 'forest', 'fossil', 'fresh', 'garden',
  'garlic', 'gentle', 'ginger', 'glacier', 'gleam', 'glider', 'globe', 'golden', 'granite', 'grape', 'guitar', 'happy',
  'harbor', 'hazel', 'heron', 'hill', 'honey', 'horizon', 'humble', 'island', 'ivory', 'jacket', 'jasmine', 'jelly',
  'jolly', 'jungle', 'kettle', 'kind', 'kitten', 'lagoon', 'lantern', 'lemon', 'lilac', 'linen', 'lively', 'lotus',
  'lucky', 'magnet', 'mango', 'maple', 'marble', 'meadow', 'mellow', 'melon', 'mint', 'mirror', 'monsoon', 'mosaic',
  'mountain', 'muffin', 'nectar', 'nimble', 'noodle', 'oasis', 'olive', 'onion', 'orange', 'orchid', 'otter', 'paddle',
  'panda', 'papaya', 'parrot', 'pearl', 'pebble', 'pepper', 'pigeon', 'pillow', 'pine', 'planet', 'plum', 'pocket',
  'pond', 'poppy', 'proud', 'puddle', 'pumpkin', 'quartz', 'quiet', 'rabbit', 'rain', 'rapid', 'raven', 'ribbon',
  'river', 'robin', 'rocket', 'saddle', 'saffron', 'sailor', 'salmon', 'sand', 'shadow', 'shiny', 'silent', 'silver',
  'sketch', 'slate', 'smooth', 'snow', 'sparrow', 'spice', 'spruce', 'squirrel', 'stone', 'storm', 'sturdy', 'summer',
  'sunny', 'sunset', 'swan', 'swift', 'tablet', 'teapot', 'temple', 'tender', 'thistle', 'thunder', 'tiger', 'timber',
  'tomato', 'trail', 'tulip', 'tunnel', 'turtle', 'umbrella', 'valley', 'velvet', 'violet', 'vivid', 'walnut', 'warm',
  'waterfall', 'whale', 'willow', 'window', 'winter', 'witty', 'wizard', 'yogurt', 'zebra', 'zephyr',
];

export const SUGGESTED_PASSWORD_WORDS = WORDS.length;

type RandomInts = (limit: number) => number;

/** A fair random whole number below `limit` from crypto.getRandomValues (no modulo bias). */
function secureInt(limit: number): number {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) throw new Error('Secure random numbers are not available here.');
  const range = 0x100000000;
  const cutoff = range - (range % limit);
  const buffer = new Uint32Array(1);
  do { cryptoApi.getRandomValues(buffer); } while (buffer[0] >= cutoff);
  return buffer[0] % limit;
}

/** Three different words and a three-digit number, e.g. "Mango-River-Tiger-482". `random` is only for tests. */
export function suggestPassword(random: RandomInts = secureInt): string {
  const picked: string[] = [];
  while (picked.length < 3) {
    const word = WORDS[random(WORDS.length)];
    if (!picked.includes(word)) picked.push(word);
  }
  const number = 100 + random(900);
  return `${picked.map((word) => word[0].toUpperCase() + word.slice(1)).join('-')}-${number}`;
}
