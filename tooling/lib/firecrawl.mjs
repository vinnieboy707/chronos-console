"use strict";
const key = process.env.FIRECRAWL_API_KEY;
export async function scrapeToMarkdown(url) {
  if (!key) throw new Error('FIRECRAWL_API_KEY missing');
  if (!/^https?:\/\//.test(url)) throw new Error('scrapeToMarkdown: url must be http(s)');
  const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({ url, formats: ['markdown'] })
  });
  if (!res.ok) throw new Error(`Firecrawl ${res.status}: ${await res.text()}`);
  return res.json();
}
