import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'src', 'dashboard');
const target = resolve(root, 'dist', 'dashboard');

mkdirSync(dirname(target), { recursive: true });
cpSync(source, target, { recursive: true });
console.log('Copied dashboard assets to dist/dashboard');
