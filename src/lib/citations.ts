import * as cheerio from "cheerio";
import type { CitationRef } from "./types";

function titleOverlapRatio(a: string, b: string): number {
  const norm = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\w\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
  const ta = norm(a);
  const tb = norm(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const w of ta) {
    if (tb.has(w)) hits++;
  }
  return hits / Math.min(ta.size, tb.size);
}

interface CrossrefItem {
  title?: string[];
  published?: { "date-parts"?: number[][] };
  issued?: { "date-parts"?: number[][] };
  "is-referenced-by-count"?: number;
  "container-title"?: string[];
  author?: Array<{ given?: string; family?: string }>;
  abstract?: string;
  URL?: string;
  DOI?: string;
}

async function queryCrossref(cleanTitle: string): Promise<Partial<CitationRef> | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const url = `https://api.crossref.org/works?query.title=${encodeURIComponent(
      cleanTitle.slice(0, 150)
    )}&rows=2&mailto=papercompass@local.research`;
    const res = await fetch(url, {
      headers: { "User-Agent": "PaperCompass/0.1 (mailto:papercompass@local.research)" },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { message?: { items?: CrossrefItem[] } };
    const items = data.message?.items || [];
    const hit = items.find((it) => it.title?.[0] && titleOverlapRatio(cleanTitle, it.title[0]) >= 0.5);
    if (!hit || !hit.title?.[0]) return null;

    const year =
      hit.published?.["date-parts"]?.[0]?.[0] ?? hit.issued?.["date-parts"]?.[0]?.[0];
    const authors = hit.author
      ?.slice(0, 4)
      .map((a) => [a.given, a.family].filter(Boolean).join(" "))
      .filter(Boolean)
      .join(", ");
    const cleanAbstract = hit.abstract
      ? hit.abstract.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 650)
      : undefined;

    return {
      title: hit.title[0],
      year,
      venue: hit["container-title"]?.[0],
      citationCount: typeof hit["is-referenced-by-count"] === "number" ? hit["is-referenced-by-count"] : undefined,
      authors: authors ? (hit.author && hit.author.length > 4 ? `${authors} et al.` : authors) : undefined,
      abstract: cleanAbstract,
      url: hit.URL || (hit.DOI ? `https://doi.org/${hit.DOI}` : undefined),
      source: "crossref",
    };
  } catch {
    return null;
  }
}

async function queryArxivByTitle(cleanTitle: string, knownArxivId?: string): Promise<Partial<CitationRef> | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const queryUrl = knownArxivId
      ? `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(knownArxivId)}`
      : `https://export.arxiv.org/api/query?search_query=ti:${encodeURIComponent(
          cleanTitle.split(/\s+/).slice(0, 10).join(" ")
        )}&max_results=3`;

    const res = await fetch(queryUrl, {
      headers: { "User-Agent": "PaperCompass/0.1 (research-reader)" },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const xml = await res.text();
    const $ = cheerio.load(xml, { xmlMode: true });

    let bestEntry: ReturnType<typeof $> | null = null;
    let bestScore = 0;

    $("entry").each((_, el) => {
      const $e = $(el);
      const t = $e.find("title").first().text().replace(/\s+/g, " ").trim();
      const score = knownArxivId ? 1 : titleOverlapRatio(cleanTitle, t);
      if (score > bestScore) {
        bestScore = score;
        bestEntry = $e;
      }
    });

    if (!bestEntry || bestScore < 0.5) return null;
    const $hit = bestEntry as ReturnType<typeof $>;
    const hitTitle = $hit.find("title").first().text().replace(/\s+/g, " ").trim();
    const abstract = $hit.find("summary").first().text().replace(/\s+/g, " ").trim().slice(0, 650);
    const idUrl = $hit.find("id").first().text().trim();
    const idMatch = idUrl.match(/arxiv\.org\/abs\/([0-9]{4}\.[0-9]{4,5})/i);
    const published = $hit.find("published").first().text().trim();
    const year = published ? parseInt(published.slice(0, 4), 10) : undefined;
    const authorsList = $hit
      .find("author > name")
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    const authors =
      authorsList.length > 4
        ? `${authorsList.slice(0, 4).join(", ")} et al.`
        : authorsList.join(", ");

    return {
      title: hitTitle || undefined,
      year: Number.isFinite(year) ? year : undefined,
      authors: authors || undefined,
      abstract: abstract || undefined,
      arxivId: idMatch ? idMatch[1] : knownArxivId,
      url: idMatch ? `https://arxiv.org/abs/${idMatch[1]}` : undefined,
      source: "arxiv",
    };
  } catch {
    return null;
  }
}

export async function lookupSingleCitation(
  ref: CitationRef,
  allowArxivApi = true
): Promise<CitationRef> {
  if (ref.source !== "paper" && ref.abstract && typeof ref.citationCount === "number") {
    return ref;
  }
  const cleanTitle = ref.title.replace(/[^\w\s\-:]/g, " ").replace(/\s+/g, " ").trim();
  if (cleanTitle.length < 8 && !ref.arxivId) return ref;

  // Query Crossref (always safe & fast) and optionally arXiv API (only on explicit user click so bulk ingest never trips arXiv 429s!)
  const [cr, ax] = await Promise.all([
    cleanTitle.length >= 8 ? queryCrossref(cleanTitle) : Promise.resolve(null),
    allowArxivApi ? queryArxivByTitle(cleanTitle, ref.arxivId) : Promise.resolve(null),
  ]);

  if (!cr && !ax) return ref;

  return {
    ...ref,
    title: cr?.title || ax?.title || ref.title,
    year: cr?.year ?? ax?.year ?? ref.year,
    venue: cr?.venue || ref.venue,
    citationCount: cr?.citationCount ?? ref.citationCount,
    authors: ax?.authors || cr?.authors || ref.authors,
    abstract: ax?.abstract || cr?.abstract || ref.abstract,
    arxivId: ax?.arxivId || ref.arxivId,
    url: ax?.url || cr?.url || ref.url,
    source: ax ? "arxiv" : "crossref",
  };
}

export async function hydrateTopReferences(
  references: Record<string, CitationRef>,
  priorityKeys: string[],
  limit = 5
): Promise<Record<string, CitationRef>> {
  const updated = { ...references };
  const keys = Array.from(new Set([...priorityKeys, ...Object.keys(references)])).slice(0, limit);
  const chunkSize = 3;
  for (let i = 0; i < keys.length; i += chunkSize) {
    const batch = keys.slice(i, i + chunkSize);
    const results = await Promise.all(
      batch.map((k) => (updated[k] ? lookupSingleCitation(updated[k], false) : Promise.resolve(null)))
    );
    batch.forEach((k, idx) => {
      const r = results[idx];
      if (r) updated[k] = r;
    });
  }
  return updated;
}
