import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createApp } from './api.mjs';

export default defineConfig({
  server: { host: '127.0.0.1' },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'firestore', test: /node_modules[\\/]@firebase[\\/]firestore[\\/]/ }] },
      },
    },
  },
  plugins: [react(), {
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
