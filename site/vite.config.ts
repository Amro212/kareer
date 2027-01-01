import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { landingDemo } from './demo-plugin.js';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',
  appType: 'mpa',
  plugins: [react(), tailwindcss(), landingDemo()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: '../site-dist',
    emptyOutDir: true,
    rolldownOptions: { input: {
      home: fileURLToPath(new URL('./index.html', import.meta.url)),
      privacy: fileURLToPath(new URL('./privacy/index.html', import.meta.url)),
      security: fileURLToPath(new URL('./security/index.html', import.meta.url)),
      terms: fileURLToPath(new URL('./terms/index.html', import.meta.url)),
      pricing: fileURLToPath(new URL('./pricing/index.html', import.meta.url)),
      setup: fileURLToPath(new URL('./setup/index.html', import.meta.url)),
      compatibility: fileURLToPath(new URL('./compatibility/index.html', import.meta.url)),
      simplifyComparison: fileURLToPath(new URL('./compare/simplify-alternative/index.html', import.meta.url)),
      tailoring: fileURLToPath(new URL('./guides/tailor-resume-and-cover-letter/index.html', import.meta.url)),
      atsResumeChecker: fileURLToPath(new URL('./tools/ats-resume-checker/index.html', import.meta.url)),
      notFound: fileURLToPath(new URL('./404.html', import.meta.url)),
      purchase: fileURLToPath(new URL('./purchase/complete/index.html', import.meta.url)),
    }, output: { codeSplitting: { groups: [
      { name: 'motion', test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
      { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
    ] } } },
  },
});
