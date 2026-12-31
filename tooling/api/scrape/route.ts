// PURPOSE: Route module or file in chronos-console.
import { NextResponse } from 'next/server';
export async function POST(req: Request) {
  const { url } = await req.json();
  if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url)) {
    return NextResponse.json({ error: 'url must be http(s) string' }, { status: 400 });
  }
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) return NextResponse.json({ error: 'server misconfigured' }, { status: 500 });
  const r = await fetch('https://api.firecrawl.dev/v1/scrape', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ url, formats: ['markdown'] }),
  });
  if (!r.ok) return NextResponse.json({ error: `scrape failed ${r.status}` }, { status: 502 });
  return NextResponse.json(await r.json());
}
