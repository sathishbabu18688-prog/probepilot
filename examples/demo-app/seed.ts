import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDemoDatabase } from './db.js';

const dbPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'demo.sqlite');
const result = seedDemoDatabase(dbPath);

if (result.seeded) {
  console.log(`Demo database seeded with ${result.count} products: ${dbPath}`);
} else {
  console.log(`Demo database already has ${result.count} products: ${dbPath}`);
}
