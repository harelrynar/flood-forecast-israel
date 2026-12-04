import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

// The app version is the newest entry in public/changelog.json. Bumping it
// there makes open apps show a "new version" notice with the release notes.
const version = JSON.parse(readFileSync('public/changelog.json', 'utf8'))[0].version;

// GitHub Pages serves the site under /<repo>/
export default defineConfig({
  base: process.env.BASE_PATH || './',
  worker: { format: 'es' },
  define: { __APP_VERSION__: JSON.stringify(version) },
});
