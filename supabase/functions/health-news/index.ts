// Supabase Edge Function: health-news
// Collects recent health headlines for the clinic dashboard (Pakistan health news + WHO news).
// Deploy: Supabase → Edge Functions → Deploy a new function → Via Editor → name it  health-news
//         → replace the sample code with this file → Deploy.

const FEEDS: { source: string; url: string }[] = [
  {
    source: "Pakistan health news",
    url: "https://news.google.com/rss/search?q=" + encodeURIComponent(
      '(dengue OR malaria OR cholera OR typhoid OR measles OR polio OR influenza OR "heat stroke" OR heatwave OR smog OR outbreak OR "health advisory" OR NIH) Pakistan when:14d'
    ) + "&hl=en-PK&gl=PK&ceid=PK:en",
  },
  { source: "WHO", url: "https://www.who.int/rss-feeds/news-english.xml" },
];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export type Item = { title: string; link: string; source: string; date: string | null };

const decode = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();

const tag = (block: string, name: string) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
};

export function parseRss(xml: string, feedSource: string): Item[] {
  const items: Item[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const block = m[0];
    let title = tag(block, "title");
    const link = tag(block, "link");
    const source = tag(block, "source") || feedSource;
    // Google News puts " - Source name" at the end of each title
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(" - " + source).length);
    const raw = tag(block, "pubDate") || tag(block, "dc:date");
    const d = raw ? new Date(raw) : null;
    if (title && /^https?:\/\//.test(link)) items.push({ title, link, source, date: d && !isNaN(+d) ? d.toISOString() : null });
  }
  return items;
}

async function fetchFeed(f: { source: string; url: string }): Promise<Item[]> {
  try {
    const res = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0 (clinic dashboard news)" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    return parseRss(await res.text(), f.source);
  } catch {
    return [];
  }
}

if (typeof Deno !== "undefined") {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    const lists = await Promise.all(FEEDS.map(fetchFeed));
    const seen = new Set<string>();
    const cutoff = Date.now() - 30 * 86400000;
    const items = lists.flat()
      .filter((i) => !i.date || Date.parse(i.date) > cutoff)
      .filter((i) => { const k = i.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => (b.date ? Date.parse(b.date) : 0) - (a.date ? Date.parse(a.date) : 0))
      .slice(0, 12);
    return new Response(JSON.stringify({ items, fetched_at: new Date().toISOString() }), {
      headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "public, max-age=1800" },
    });
  });
}
