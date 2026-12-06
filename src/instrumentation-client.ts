// Runs in the browser before the app starts. Older Android phones lack a few functions the app
// relies on (crypto.randomUUID above all: every save needs one), so they are added here.
import { installPolyfills } from './lib/polyfills';

installPolyfills();
