import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ToolItem } from '../../types/tool';

// Change this ONE line if your domain changes (no trailing slash)
const SITE_URL = 'https://all4.vercel.app';
const SITE_NAME = 'all4';

interface SEOHeadProps {
  tool?: ToolItem;
  customTitle?: string;
  customDescription?: string;
}

// Finds a <meta>/<link> in <head> or creates it, then sets its value.
function setTag(selector: string, create: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector(selector) as HTMLElement | null;
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

const meta = (key: 'name' | 'property', val: string) => () => {
  const m = document.createElement('meta');
  m.setAttribute(key, val);
  return m;
};

export const SEOHead: React.FC<SEOHeadProps> = ({ tool, customTitle, customDescription }) => {
  const location = useLocation();

  const title = tool
    ? `${tool.seoTitle} | ${SITE_NAME}`
    : customTitle
    ? `${customTitle} | ${SITE_NAME}`
    : 'all4 - Free Online PDF, Image, Text & Utility Tools';

  const description = tool
    ? tool.seoDescription
    : customDescription ||
      'all4 is a free private browser toolkit: PDF to image, image to PDF, password generator, word counter, QR codes, converters, and more. Zero file uploads.';

  // Home = "/", others keep their exact path (e.g. /Pdf-Merge). No trailing slash duplicates.
  const cleanPath = location.pathname === '/' ? '/' : location.pathname.replace(/\/+$/, '');
  const fullUrl = `${SITE_URL}${cleanPath === '/' ? '/' : cleanPath}`;

  useEffect(() => {
    document.title = title;

    setTag('meta[name="description"]', meta('name', 'description'), 'content', description);
    setTag('meta[name="robots"]', meta('name', 'robots'), 'content', 'index, follow, max-image-preview:large, max-snippet:-1');
    if (tool) {
      setTag('meta[name="keywords"]', meta('name', 'keywords'), 'content', tool.keywords.join(', '));
    }

    // Canonical URL: tells Google the one "official" URL of this page
    setTag('link[rel="canonical"]', () => {
      const l = document.createElement('link');
      l.setAttribute('rel', 'canonical');
      return l;
    }, 'href', fullUrl);

    // Open Graph (WhatsApp, Facebook, LinkedIn previews)
    setTag('meta[property="og:type"]', meta('property', 'og:type'), 'content', 'website');
    setTag('meta[property="og:site_name"]', meta('property', 'og:site_name'), 'content', SITE_NAME);
    setTag('meta[property="og:title"]', meta('property', 'og:title'), 'content', title);
    setTag('meta[property="og:description"]', meta('property', 'og:description'), 'content', description);
    setTag('meta[property="og:url"]', meta('property', 'og:url'), 'content', fullUrl);

    // Twitter / X
    setTag('meta[name="twitter:card"]', meta('name', 'twitter:card'), 'content', 'summary');
    setTag('meta[name="twitter:title"]', meta('name', 'twitter:title'), 'content', title);
    setTag('meta[name="twitter:description"]', meta('name', 'twitter:description'), 'content', description);

    // Structured data (JSON-LD) - helps Google show rich results
    const schemas: object[] = tool
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'WebApplication',
            name: tool.name,
            description: tool.fullDescription,
            url: fullUrl,
            applicationCategory: 'UtilitiesApplication',
            operatingSystem: 'All',
            isAccessibleForFree: true,
            offers: { '@type': 'Offer', price: '0.00', priceCurrency: 'USD' },
            featureList: tool.features,
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
              { '@type': 'ListItem', position: 2, name: tool.name, item: fullUrl },
            ],
          },
          ...(tool.faqs.length > 0
            ? [
                {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: tool.faqs.map((f) => ({
                    '@type': 'Question',
                    name: f.question,
                    acceptedAnswer: { '@type': 'Answer', text: f.answer },
                  })),
                },
              ]
            : []),
        ]
      : [
          {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: SITE_NAME,
            url: `${SITE_URL}/`,
          },
        ];

    let scriptTag = document.getElementById('json-ld-schema');
    if (!scriptTag) {
      scriptTag = document.createElement('script');
      scriptTag.id = 'json-ld-schema';
      scriptTag.setAttribute('type', 'application/ld+json');
      document.head.appendChild(scriptTag);
    }
    scriptTag.textContent = JSON.stringify(schemas.length === 1 ? schemas[0] : schemas);

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [title, description, fullUrl, tool]);

  return null;
};
