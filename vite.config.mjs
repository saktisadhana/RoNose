import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './api.mjs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const git = command => { try { return execSync(command, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const commit = git('git rev-parse --short HEAD') || 'tanpa-git';
const release = { version: pkg.version, name: pkg.release, commit: git('git status --porcelain') ? `${commit}+lokal` : commit, builtAt: new Date().toISOString() };

export default defineConfig({
  define: { __RELEASE__: JSON.stringify(release) },
  server: { host: '127.0.0.1' },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'firestore', test: /node_modules[\\/]@firebase[\\/]firestore[\\/]/ }] },
      },
    },
  },
  plugins: [react(), {
    name: 'ronose-version',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(release) }); },
    // The release stamp is read once at startup, so a version bump restarts the dev server to show it.
    configureServer(server) {
      const file = fileURLToPath(new URL('./package.json', import.meta.url));
      server.watcher.add(file);
      server.watcher.on('change', path => { if (path === file) void server.restart(); });
    },
  }, {
    name: 'ronose-api',
    configureServer(server) {
      const app = createApp();
      server.middlewares.use((req, res, next) => {
        if (req.url.startsWith('/api/')) return app(req, res);
        next();
      });
      server.httpServer?.once('close', () => app.locals.closeDatabase());
    },
  }],
});
