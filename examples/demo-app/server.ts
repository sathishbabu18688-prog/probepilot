import 'dotenv/config';
import { startDemoServer } from './app.js';

const port = Number(process.env.DEMO_PORT ?? 4320);
const server = await startDemoServer({ port });
console.log(`Demo Shop is running at ${server.url}`);
console.log('API: /api/health  |  Web login: /login  |  Demo account: qa@example.com / demo1234');

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
