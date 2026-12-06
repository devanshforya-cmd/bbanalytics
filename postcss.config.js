// The order matters. Tailwind writes the stylesheet, then the next two make it readable on older
// Android (Chrome / WebView 85 and up): cascade layers and oklch colours are rewritten into plain CSS,
// and postcss-legacy-android adds fallbacks for dvh, logical properties and the individual transforms.
module.exports = {
  plugins: {
    '@tailwindcss/postcss': {},
    '@csstools/postcss-oklab-function': { preserve: false },
    '@csstools/postcss-cascade-layers': {},
    './postcss-legacy-android.js': {},
  },
};
