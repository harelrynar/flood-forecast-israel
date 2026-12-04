import { defineConfig } from 'vite';
// GitHub Pages serves the site under /<repo>/
export default defineConfig({ base: process.env.BASE_PATH || './', worker: { format: 'es' } });
