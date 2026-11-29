// Auto-generates public/sitemap.xml from your tools list.
// Runs automatically before every build, or manually: npm run sitemap
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const SITE_URL = 'https://all4.vercel.app'; // <-- change if your domain changes

// Read all tool slugs from src/data/tools.ts
const source = readFileSync('src/data/tools.ts', 'utf8');
const slugs = [...source.matchAll(/^\s*slug:\s*"([^"]+)"/gm)].map((m) => m[1]);

// Same rule as toRoutePath() in tools.ts: "word-counter" -> "/Word-Counter"
const toRoute = (slug) =>
  '/' + slug.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('-');

const today = new Date().toISOString().slice(0, 10);
const pages = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  ...slugs.map((s) => ({ path: toRoute(s), changefreq: 'monthly', priority: '0.8' })),
];

const xml =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  pages
    .map(
      (p) =>
        `  <url>\n    <loc>${SITE_URL}${p.path}</loc>\n    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>${p.changefreq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>`
    )
    .join('\n') +
  '\n</urlset>\n';

mkdirSync('public', { recursive: true });
writeFileSync('public/sitemap.xml', xml);
console.log(`sitemap.xml created with ${pages.length} URLs`);
