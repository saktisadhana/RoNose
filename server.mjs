import { createApp } from './api.mjs';

const app = createApp({ serveBuild: true });
const server = app.listen(Number(process.env.PORT ?? 4180), '127.0.0.1', () => {
  console.log(`RoNose: http://127.0.0.1:${server.address().port}`);
});
server.once('close', app.locals.closeDatabase);
