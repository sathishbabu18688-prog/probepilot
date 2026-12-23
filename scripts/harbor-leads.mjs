#!/usr/bin/env node
// Check Harbor (harbormarket.ai) for open buyer requests that fit the
// ProbePilot testing service. Runs from GitHub Actions once a day.
// When a new matching request appears, it opens a GitHub issue so the
// repository owner gets an email notification.
//
// Uses only public Harbor pages. No login, no cookies, no secrets.
// Run locally with: node scripts/harbor-leads.mjs --dry-run

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const BASE = (process.env.HARBOR_BASE_URL ?? 'https://harbormarket.ai').replace(/\/$/, '');
const DRY_RUN = process.argv.includes('--dry-run');
const TITLE_PREFIX = 'Harbor lead';

// Harbor pages to check. Development category plus keyword searches, so a
// testing request in another category is still found.
const QUERIES = [
  '/requests?category=development&lang=en',
  '/requests?q=test&lang=en',
  '/requests?q=testing&lang=en',
  '/requests?q=automation&lang=en',
  '/requests?q=website&lang=en',
];

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&middot;/gi, '\u00b7')
    .replace(/&ndash;/gi, '\u2013')
    .replace(/&mdash;/gi, '\u2014')
    .replace(/&hellip;/gi, '\u2026')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function htmlToText(html) {
  const withLinks = html.replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const text = label.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const absolute = href.startsWith('/') ? BASE + href : href;
    return text ? `${text} (${absolute})` : absolute;
  });
  const spaced = withLinks
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|li|h[1-6]|article|section|tr|ul|ol)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(spaced)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

function extractMain(html) {
  const match = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  return match ? match[1] : html;
}

function readPage(html) {
  const main = extractMain(html);
  if (/No open requests found/i.test(main)) {
    return { empty: true, text: '', links: [] };
  }
  const withoutForm = main.includes('</form>') ? main.slice(main.indexOf('</form>') + '</form>'.length) : main;

  const links = [];
  for (const m of withoutForm.matchAll(/href="([^"]+)"/gi)) {
    const href = decodeEntities(m[1]);
    const absolute = href.startsWith('/') ? BASE + href : href;
    if (!absolute.startsWith(BASE)) continue;
    const path = absolute.slice(BASE.length);
    if (/^\/requests?\/[^/?#]+/i.test(path) || /^\/request\b/i.test(path)) {
      if (!links.includes(absolute)) links.push(absolute);
    }
  }

  const textLines = htmlToText(withoutForm).filter((line) => {
    if (line === 'Requests' || line === 'Filter') return false;
    if (/^\d+$/.test(line)) return false;
    if (/^Open requests from buyers\./i.test(line)) return false;
    return true;
  });

  return { empty: textLines.length === 0, text: textLines.join('\n'), links };
}

async function fetchPage(path) {
  const url = BASE + path;
  const res = await fetch(url, {
    headers: { 'user-agent': 'ProbePilotHarborWatch/1.0 (+https://github.com/sathishbabu18688-prog/probepilot)' },
  });
  if (!res.ok) throw new Error(`GET ${url} returned HTTP ${res.status}`);
  return res.text();
}

function previousIssues() {
  if (DRY_RUN) return [];
  const out = execFileSync(
    'gh',
    ['issue', 'list', '--state', 'all', '--limit', '200', '--search', `${TITLE_PREFIX} in:title`, '--json', 'body'],
    { encoding: 'utf8' },
  );
  return JSON.parse(out || '[]');
}

function collectPrevious(bodyList) {
  const linkSet = new Set();
  const hashSet = new Set();
  for (const { body } of bodyList) {
    const links = body.match(/<!-- harbor-links-b64: ([A-Za-z0-9+/=]*) -->/);
    if (links) {
      try {
        for (const link of Buffer.from(links[1], 'base64').toString('utf8').split('\n')) {
          if (link) linkSet.add(link);
        }
      } catch {
        // Ignore a damaged marker and keep checking the other issues.
      }
    }
    const hash = body.match(/<!-- harbor-text-hash: ([0-9a-f]+) -->/);
    if (hash) hashSet.add(hash[1]);
  }
  return { linkSet, hashSet };
}

async function main() {
  const pages = [];
  for (const query of QUERIES) {
    const html = await fetchPage(query);
    const page = readPage(html);
    if (!page.empty) pages.push({ query, ...page });
  }

  if (pages.length === 0) {
    console.log('No matching Harbor requests right now.');
    return;
  }

  const allLinks = [...new Set(pages.flatMap((page) => page.links))].sort();
  const allText = pages
    .map((page) => page.text)
    .filter(Boolean)
    .join('\n\n---\n\n');
  const textHash = createHash('sha256').update(allText).digest('hex');
  const linksB64 = Buffer.from(allLinks.join('\n'), 'utf8').toString('base64');

  const { linkSet, hashSet } = collectPrevious(previousIssues());
  const newLinks = allLinks.filter((link) => !linkSet.has(link));
  const hasNew = allLinks.length > 0 ? newLinks.length > 0 : !hashSet.has(textHash);

  if (!hasNew) {
    console.log('Harbor has open requests, but no new ones since the last alert.');
    return;
  }

  console.log(`New Harbor request(s): ${newLinks.length > 0 ? newLinks.join(', ') : 'request list changed'}`);
  const body = [
    'These open buyer requests on Harbor may fit your ProbePilot testing service:',
    '',
    allText,
    '',
    'Next steps:',
    `- Open the request(s) on Harbor and apply with your price and delivery time: ${BASE}/requests`,
    `- Check your Harbor messages: ${BASE}/messages`,
    `- Review your listing: ${BASE}/sell/listings`,
    '',
    'Harbor sends you a message when a buyer contacts you directly. This alert only covers public buyer requests.',
    '',
    `<!-- harbor-links-b64: ${linksB64} -->`,
    `<!-- harbor-text-hash: ${textHash} -->`,
  ].join('\n');

  if (DRY_RUN) {
    console.log('\n--- Issue body that would be posted ---\n' + body);
    return;
  }

  const date = new Date().toISOString().slice(0, 10);
  const title = `${TITLE_PREFIX}: new buyer request on Harbor (${date})`;
  const owner = process.env.GITHUB_REPOSITORY?.split('/')[0];
  const args = ['issue', 'create', '--title', title, '--body', body];
  if (owner) args.push('--assignee', owner);

  try {
    console.log(execFileSync('gh', args, { encoding: 'utf8' }));
  } catch (error) {
    if (!owner) throw error;
    console.log('Could not assign the issue to the owner, creating it without an assignee.');
    console.log(execFileSync('gh', ['issue', 'create', '--title', title, '--body', body], { encoding: 'utf8' }));
  }
}

main().catch((error) => {
  console.error('Harbor lead check failed:', error.message);
  process.exitCode = 1;
});
