import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { seedDemoDatabase } from './db.js';

export const DEMO_EMAIL = 'qa@example.com';
export const DEMO_PASSWORD = 'demo1234';
export const DEMO_API_TOKEN = 'demo-token-qa-123';

interface DemoUser {
  name: string;
  email: string;
}

interface ProductRecord {
  id: number;
  name: string;
  category: string;
  price: number;
  stock: number;
}

export interface DemoAppOptions {
  dbPath: string;
}

export interface DemoApp {
  app: Express;
  close(): Promise<void>;
}

const DEFAULT_DB_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'demo.sqlite');

export function createDemoApp(options: DemoAppOptions): DemoApp {
  seedDemoDatabase(options.dbPath);
  const database = new DatabaseSync(options.dbPath);
  database.exec('PRAGMA journal_mode = WAL;');
  const sessions = new Map<string, DemoUser>();
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));

  const allProducts = (): ProductRecord[] =>
    database
      .prepare('SELECT id, name, category, price, stock FROM products ORDER BY id')
      .all() as unknown as ProductRecord[];
  const searchProducts = (search: string): ProductRecord[] => {
    const term = `%${search}%`;
    return database
      .prepare(
        'SELECT id, name, category, price, stock FROM products WHERE name LIKE ? OR category LIKE ? ORDER BY id',
      )
      .all(term, term) as unknown as ProductRecord[];
  };
  const findProduct = (id: number): ProductRecord | undefined =>
    database
      .prepare('SELECT id, name, category, price, stock FROM products WHERE id = ?')
      .get(id) as unknown as ProductRecord | undefined;

  // ---------- JSON API ----------
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'demo-shop', version: '1.0.0', timestamp: new Date().toISOString() });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    if (email !== DEMO_EMAIL || password !== DEMO_PASSWORD) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    res.json({
      token: DEMO_API_TOKEN,
      user: { name: 'QA Demo', email: DEMO_EMAIL },
    });
  });

  const requireApiToken = (req: Request, res: Response, next: NextFunction): void => {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const token = match?.[1] ?? '';
    if (!safeEqual(token, DEMO_API_TOKEN)) {
      res.status(401).json({ error: 'Unauthorized. Send Authorization: Bearer <token>.' });
      return;
    }
    next();
  };

  app.get('/api/products', requireApiToken, (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const items = search ? searchProducts(search) : allProducts();
    res.json({ items, total: items.length, query: search || null });
  });

  app.get('/api/products/:id', requireApiToken, (req: Request, res: Response) => {
    const rawId = String(req.params.id ?? '');
    if (!/^\d+$/.test(rawId)) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const product = findProduct(Number(rawId));
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    res.json(product);
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // ---------- Server-rendered web app ----------
  const currentUser = (req: Request): DemoUser | undefined => {
    const token = parseCookies(req.headers.cookie)['demo_session'];
    return token ? sessions.get(token) : undefined;
  };

  app.get('/', (req: Request, res: Response) => {
    res.redirect(currentUser(req) ? '/dashboard' : '/login');
  });

  app.get('/login', (req: Request, res: Response) => {
    if (currentUser(req)) {
      res.redirect('/dashboard');
      return;
    }
    res.type('html').send(renderLoginPage());
  });

  app.post('/login', (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (email !== DEMO_EMAIL || password !== DEMO_PASSWORD) {
      res.status(401).type('html').send(renderLoginPage('Invalid email or password.'));
      return;
    }
    const token = randomBytes(24).toString('hex');
    sessions.set(token, { name: 'QA Demo', email: DEMO_EMAIL });
    res.setHeader(
      'Set-Cookie',
      `demo_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 8}`,
    );
    res.redirect(303, '/dashboard');
  });

  app.get('/dashboard', (req: Request, res: Response) => {
    const user = currentUser(req);
    if (!user) {
      res.redirect(302, '/login');
      return;
    }
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const products = search ? searchProducts(search) : allProducts();
    const total = allProducts().length;
    res.type('html').send(renderDashboardPage({ user, search, products, total }));
  });

  app.post('/logout', (req: Request, res: Response) => {
    const token = parseCookies(req.headers.cookie)['demo_session'];
    if (token) sessions.delete(token);
    res.setHeader('Set-Cookie', 'demo_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.redirect(303, '/login');
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).type('html').send(simplePage('Not found', '<h1>Page not found</h1><p><a href="/">Go back</a></p>'));
  });

  return {
    app,
    async close() {
      sessions.clear();
      try {
        database.close();
      } catch {
        // The database may already be closed during shutdown.
      }
    },
  };
}

export async function startDemoServer(
  options: { port?: number; host?: string; dbPath?: string } = {},
): Promise<{ url: string; port: number; close(): Promise<void> }> {
  const demo = createDemoApp({ dbPath: options.dbPath ?? DEFAULT_DB_PATH });
  const server: Server = createServer(demo.app);
  const host = options.host ?? '127.0.0.1';
  const wantedPort = options.port ?? 4320;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(wantedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : wantedPort;
  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await demo.close();
    },
  };
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function simplePage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} - Demo Shop</title><style>${DEMO_CSS}</style></head><body class="plain"><main class="plain-main">${body}</main></body></html>`;
}

function renderLoginPage(error?: string): string {
  const body = `
    <section class="login-wrap">
      <div class="login-card">
        <div class="brand-row"><span class="logo">DS</span><span>Demo Shop</span><span class="env-tag">QA sandbox</span></div>
        <h1>Sign in to Demo Shop</h1>
        <p class="lede">Use the sample account to test the product inventory.</p>
        ${error ? `<p id="login-error" class="form-error" role="alert">${esc(error)}</p>` : '<p id="login-error" class="form-error" role="alert" hidden></p>'}
        <form method="post" action="/login" class="login-form">
          <label for="email">Email</label>
          <input id="email" name="email" type="email" autocomplete="username" placeholder="qa@example.com" required>
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="current-password" placeholder="Your password" required>
          <button id="login-button" type="submit">Sign in</button>
        </form>
        <p class="hint">Demo login: <code>qa@example.com</code> / <code>demo1234</code></p>
      </div>
      <aside class="login-note">
        <p class="eyebrow">ProbePilot demo target</p>
        <h2>A small shop built only for test practice.</h2>
        <p>Its API, SQLite database and web pages are checked by the example tests in this repository.</p>
        <ul>
          <li>REST API under <code>/api</code></li>
          <li>SQLite table <code>products</code></li>
          <li>Cookie-based web login</li>
        </ul>
      </aside>
    </section>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in - Demo Shop</title>
<style>${DEMO_CSS}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function renderDashboardPage(input: {
  user: DemoUser;
  search: string;
  products: ProductRecord[];
  total: number;
}): string {
  const { user, search, products, total } = input;
  const rows = products
    .map((product) => {
      const inStock = product.stock > 0;
      return `<tr data-testid="product-row">
        <td><strong>${esc(product.name)}</strong><span class="sku">SKU-${String(product.id).padStart(4, '0')}</span></td>
        <td>${esc(product.category)}</td>
        <td class="money">$${product.price.toFixed(2)}</td>
        <td><span class="stock ${inStock ? 'in' : 'out'}">${inStock ? `${product.stock} in stock` : 'Out of stock'}</span></td>
      </tr>`;
    })
    .join('');

  const content =
    products.length === 0
      ? `<div class="empty" data-testid="empty-state"><strong>No products found</strong><p>Try a different search, such as "lamp" or "Home".</p></div>`
      : `<div class="table-wrap"><table>
          <thead><tr><th>Product</th><th>Category</th><th class="money">Price</th><th>Availability</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Product inventory - Demo Shop</title>
<style>${DEMO_CSS}</style>
</head>
<body>
<header class="topbar">
  <a class="brand-row" href="/dashboard"><span class="logo">DS</span><span>Demo Shop</span></a>
  <div class="top-actions">
    <span class="who">${esc(user.name)} &middot; ${esc(user.email)}</span>
    <form method="post" action="/logout"><button id="logout-button" class="ghost" type="submit">Sign out</button></form>
  </div>
</header>
<main class="shell">
  <p class="eyebrow">Inventory</p>
  <h1>Product inventory</h1>
  <p class="lede">Browse the sample catalogue. Search by product name or category.</p>
  <form class="search" method="get" action="/dashboard" role="search">
    <label for="search">Search products</label>
    <div class="search-row">
      <input id="search" name="search" data-testid="search-input" type="search" value="${esc(search)}" placeholder="Search by name or category">
      <button id="search-button" data-testid="search-button" type="submit">Search</button>
      ${search ? '<a class="clear" href="/dashboard">Clear</a>' : ''}
    </div>
  </form>
  <section class="panel">
    <div class="panel-head">
      <h2>${search ? `Results for "${esc(search)}"` : 'All products'}</h2>
      <p data-testid="product-count">Showing ${products.length} of ${total} products</p>
    </div>
    ${content}
  </section>
</main>
</body>
</html>`;
}

const DEMO_CSS = `
  :root { --bg:#f2f4f0; --surface:#fff; --ink:#18231e; --muted:#68766f; --line:#dce3dc; --brand:#1b5c4a; --brand-dark:#123b30; --lime:#d8f36b; --red:#b93127; --red-bg:#fbe8e5; --green:#17724f; --green-bg:#e2f4ea; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif; }
  a { color:var(--brand); }
  button,input { font:inherit; }
  .plain { display:grid; place-items:center; min-height:100vh; padding:24px; }
  .plain-main { width:min(520px,100%); background:#fff; border:1px solid var(--line); border-radius:16px; padding:28px; }
  .login-wrap { min-height:100vh; display:grid; grid-template-columns:minmax(0,500px) minmax(0,420px); gap:56px; align-items:center; justify-content:center; padding:40px 24px; background:radial-gradient(circle at 12% 8%,#e3f0e8,transparent 38%),var(--bg); }
  .login-card { background:#fff; border:1px solid var(--line); border-radius:20px; padding:34px; box-shadow:0 24px 60px rgba(18,59,48,.10); }
  .brand-row { display:inline-flex; align-items:center; gap:10px; font-weight:800; text-decoration:none; color:inherit; letter-spacing:-.01em; }
  .logo { width:32px; height:32px; border-radius:9px; background:var(--brand); color:var(--lime); display:grid; place-items:center; font-size:12px; font-weight:900; letter-spacing:.02em; }
  .env-tag { font-size:10.5px; font-weight:800; text-transform:uppercase; letter-spacing:.07em; background:var(--green-bg); color:var(--green); border-radius:999px; padding:3px 8px; }
  h1 { font-size:clamp(27px,3.2vw,36px); line-height:1.1; letter-spacing:-.03em; margin:26px 0 10px; }
  .lede { color:var(--muted); margin:0 0 24px; font-size:15.5px; }
  .login-card .lede { margin-bottom:22px; }
  .login-form { display:grid; gap:8px; }
  .login-form label, .search label { font-size:12px; font-weight:800; text-transform:uppercase; letter-spacing:.07em; color:var(--muted); }
  input[type=email], input[type=password], input[type=search] { width:100%; border:1px solid #cfd8d0; border-radius:10px; padding:11px 13px; background:#fbfcfa; color:var(--ink); outline:none; }
  input:focus { border-color:var(--brand); box-shadow:0 0 0 3px rgba(27,92,74,.14); background:#fff; }
  .login-form input { margin-bottom:8px; }
  .login-form button, .search button { border:0; border-radius:10px; padding:12px 18px; background:var(--brand); color:#fff; font-weight:750; cursor:pointer; }
  .login-form button:hover, .search button:hover { background:var(--brand-dark); }
  .form-error { background:var(--red-bg); color:var(--red); border-radius:9px; padding:10px 12px; font-size:13.5px; font-weight:650; margin:0 0 16px; }
  .hint { margin:20px 0 0; color:var(--muted); font-size:13px; }
  code { font:12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; background:#eef2ee; padding:1px 5px; border-radius:4px; color:#25443a; }
  .login-note { max-width:400px; }
  .eyebrow { margin:0 0 10px; font-size:11.5px; font-weight:850; text-transform:uppercase; letter-spacing:.1em; color:var(--brand); }
  .login-note h2 { font-size:30px; line-height:1.14; letter-spacing:-.025em; margin:0 0 14px; }
  .login-note p:not(.eyebrow) { color:var(--muted); }
  .login-note ul { padding-left:18px; color:var(--muted); display:grid; gap:6px; margin-top:16px; }
  .topbar { display:flex; flex-wrap:wrap; gap:14px; align-items:center; justify-content:space-between; padding:16px 32px; background:var(--brand-dark); color:#fff; }
  .topbar .brand-row { color:#fff; }
  .topbar .logo { background:var(--lime); color:var(--brand-dark); }
  .top-actions { display:flex; align-items:center; gap:14px; }
  .who { font-size:13px; color:#bfd5cb; }
  .ghost { background:transparent; border:1px solid rgba(255,255,255,.32); color:#fff; border-radius:8px; padding:7px 12px; cursor:pointer; font-weight:650; }
  .shell { max-width:1100px; margin:0 auto; padding:42px 24px 64px; }
  .shell h1 { margin-top:0; }
  .search { margin:0 0 22px; display:grid; gap:7px; max-width:640px; }
  .search-row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  .search-row input { flex:1 1 220px; width:auto; background:#fff; }
  .clear { font-size:13px; font-weight:650; padding:8px 4px; }
  .panel { background:#fff; border:1px solid var(--line); border-radius:16px; overflow:hidden; box-shadow:0 12px 32px rgba(18,45,35,.05); }
  .panel-head { display:flex; flex-wrap:wrap; gap:8px 16px; align-items:center; justify-content:space-between; padding:18px 22px; border-bottom:1px solid var(--line); }
  .panel-head h2 { font-size:17px; margin:0; letter-spacing:-.01em; }
  .panel-head p { margin:0; color:var(--muted); font-size:13.5px; }
  .table-wrap { overflow-x:auto; }
  table { width:100%; border-collapse:collapse; font-size:14.5px; }
  th { text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); padding:12px 22px; background:#fafbf8; border-bottom:1px solid var(--line); }
  td { padding:15px 22px; border-bottom:1px solid var(--line); vertical-align:middle; }
  tr:last-child td { border-bottom:0; }
  .sku { display:block; color:var(--muted); font-size:12px; margin-top:2px; }
  .money { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
  th.money { text-align:right; }
  .stock { display:inline-block; border-radius:999px; padding:4px 9px; font-size:12px; font-weight:750; white-space:nowrap; }
  .stock.in { background:var(--green-bg); color:var(--green); }
  .stock.out { background:var(--red-bg); color:var(--red); }
  .empty { padding:40px 22px; text-align:center; color:var(--muted); }
  .empty strong { color:var(--ink); display:block; margin-bottom:4px; font-size:16px; }
  .empty p { margin:0; }
  @media (max-width:880px) { .login-wrap { grid-template-columns:1fr; gap:28px; } .login-note { display:none; } .topbar { padding:14px 18px; } .shell { padding:30px 16px 48px; } th,td { padding-left:16px; padding-right:16px; } }
`;
