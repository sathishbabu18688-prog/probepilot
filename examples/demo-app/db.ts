import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface DemoProduct {
  name: string;
  category: string;
  price: number;
  stock: number;
}

export const DEMO_PRODUCTS: DemoProduct[] = [
  { name: 'Atlas Backpack', category: 'Accessories', price: 79, stock: 14 },
  { name: 'Breeze Water Bottle', category: 'Accessories', price: 24.5, stock: 42 },
  { name: 'Cedar Desk Lamp', category: 'Home', price: 59, stock: 8 },
  { name: 'Drift Wireless Headphones', category: 'Electronics', price: 149.99, stock: 0 },
  { name: 'Ember Coffee Grinder', category: 'Kitchen', price: 45, stock: 21 },
];

/** Create the demo products table and insert sample rows if it is empty. */
export function seedDemoDatabase(dbPath: string): { seeded: boolean; count: number } {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const database = new DatabaseSync(dbPath);
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price REAL NOT NULL CHECK (price > 0),
        stock INTEGER NOT NULL CHECK (stock >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const row = database.prepare('SELECT COUNT(*) AS count FROM products').get() as { count: number };
    if (row.count > 0) {
      return { seeded: false, count: row.count };
    }

    const insert = database.prepare(
      'INSERT INTO products (name, category, price, stock) VALUES (?, ?, ?, ?)',
    );
    database.exec('BEGIN');
    try {
      for (const product of DEMO_PRODUCTS) {
        insert.run(product.name, product.category, product.price, product.stock);
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    return { seeded: true, count: DEMO_PRODUCTS.length };
  } finally {
    database.close();
  }
}
