# SEO Guide for all4 (learning notes)

## 1. What each file does

| File | Job (simple words) |
|---|---|
| `public/sitemap.xml` | A list of all your pages. Google reads it to find pages faster. |
| `public/robots.txt` | A note for bots: "you may crawl everything, and my sitemap is here". |
| `public/favicon.svg` | Small icon shown in the browser tab and in Google results. |
| `index.html` | The first HTML Google downloads. Holds default title, description, canonical. |
| `src/components/common/SEOHead.tsx` | Changes title, description, canonical, Open Graph and JSON-LD for EACH page when it opens. |
| `scripts/generate-sitemap.mjs` | Rebuilds sitemap.xml automatically from `tools.ts`. |
| `vercel.json` | Makes sure `/sitemap.xml` and `/robots.txt` are served as real files, not as your React app. |

## 2. Where to put each file

```
your-project/
├── public/                  <- create this folder (it did not exist)
│   ├── sitemap.xml
│   ├── robots.txt
│   └── favicon.svg
├── scripts/
│   └── generate-sitemap.mjs
├── src/
│   ├── App.tsx              <- replace
│   └── components/common/SEOHead.tsx   <- replace
├── index.html               <- replace
├── package.json             <- replace (only scripts changed)
├── vite.config.ts           <- replace (malware removed)
└── vercel.json              <- replace
```
Also DELETE the `init` file from the project root.

Anything inside `public/` is copied to the website root, so
`public/sitemap.xml` becomes `https://all4.vercel.app/sitemap.xml`.

## 3. Key concepts

- **Crawl**: Googlebot visits your page. **Index**: Google stores it. **Rank**: Google decides the order in results. A sitemap helps crawl + index. It does not guarantee ranking.
- **Canonical URL**: if the same page can open with different URLs, canonical tells Google which one is official. Your URLs are Title-Case (`/Pdf-Merge`), so the sitemap uses exactly those.
- **Title + meta description**: the blue link and grey text in Google results. Title about 50-60 characters, description about 150-160.
- **Open Graph**: controls the preview card when your link is shared on WhatsApp, Facebook, LinkedIn.
- **JSON-LD structured data**: machine-readable info (this is a free web app, here are its FAQs). It can give rich results.
- **Client-side rendering (CSR)**: your React app builds the page in the browser. Google can run JavaScript, but slower than reading plain HTML. Pre-rendering or Next.js improves this later.

## 4. After deploying (do in this order)

1. Open `https://all4.vercel.app/sitemap.xml` and `/robots.txt` in a browser. Both must show text, not your app.
2. Go to Google Search Console and add the property (URL prefix: `https://all4.vercel.app`).
3. Verify ownership (HTML tag method: paste the given `<meta>` into `index.html`).
4. Sitemaps menu, enter `sitemap.xml`, press Submit.
5. URL Inspection: paste your home URL and a few tool URLs, press "Request indexing".
6. Check "Pages" report after a few days. First results usually take 1 to 4 weeks.

## 5. When you add a new tool

1. Add it in `src/data/tools.ts` (with `seoTitle`, `seoDescription`, `faqs`).
2. Run `npm run build`. The sitemap regenerates by itself.
3. Deploy. Search Console re-reads the sitemap on its own.

## 6. More things that boost SEO (next steps)

- Make a 1200x630 image `public/og-image.png`, then add `og:image` and use `twitter:card = summary_large_image`.
- Write unique, useful text on each tool page (how to use, examples). Thin pages rank poorly.
- Get backlinks: Product Hunt, Reddit, dev communities, your portfolio and GitHub README.
- Keep the site fast (Core Web Vitals). Your build is one 2.5 MB single file; code-splitting would help.
- Consider moving to Next.js for server-side rendering.
