import * as cheerio from "cheerio";
import type {
  AcronymEntry,
  CitationRef,
  PaperFigure,
  PaperParagraph,
  PaperRecord,
  PaperSection,
} from "./types";

const KNOWN_BENCHMARKS = [
  "Cityscapes",
  "ACDC",
  "SMIYC",
  "RoadAnomaly",
  "RoadObstacle",
  "Fishyscapes",
  "LostAndFound",
  "Waymo",
  "nuScenes",
  "BDD100K",
  "ImageNet-C",
  "ImageNet-R",
  "ImageNet-A",
  "ImageNet",
  "COCO",
  "ADE20K",
  "PASCAL VOC",
  "DAVIS",
  "MOSE",
  "GTA5",
  "SYNTHIA",
  "Mapillary",
  "KITTI",
  "MIST",
  "NUDT-MIRSDT",
  "ITSDT-15K",
];

export function normalizeArxivId(input: string): string | null {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(
    /arxiv\.org\/(?:abs|pdf|html)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z\-]+\/[0-9]{7}(?:v\d+)?)/i
  );
  if (urlMatch) {
    return urlMatch[1].replace(/\.pdf$/i, "");
  }
  const ar5ivMatch = trimmed.match(
    /ar5iv\.labs\.arxiv\.org\/html\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)/i
  );
  if (ar5ivMatch) {
    return ar5ivMatch[1];
  }
  const bareMatch = trimmed.match(/^([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)$/);
  if (bareMatch) {
    return bareMatch[1];
  }
  return null;
}

interface ArxivMeta {
  arxivId: string;
  title: string;
  authors: string[];
  year: number;
  abstract: string;
  pdfUrl: string;
  comment?: string;
}

function cleanAbstract(raw: string): string {
  return raw
    .replace(/\\url\{([^}]+)\}/g, "$1")
    .replace(/~/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchArxivMetadataFromAbsPage(cleanId: string): Promise<ArxivMeta | null> {
  try {
    const res = await fetch(`https://arxiv.org/abs/${encodeURIComponent(cleanId)}`, {
      headers: { "User-Agent": "PaperCompass/0.1 (research-reader)" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const html = await res.text();
    const $ = cheerio.load(html);

    const metaTitle = $('meta[name="citation_title"]').attr("content")?.trim();
    const h1Title = $("h1.title").first().text().replace(/^Title:\s*/i, "").trim();
    const title = (metaTitle || h1Title || "").replace(/\s+/g, " ").trim();
    if (!title) return null;

    const authors = $('meta[name="citation_author"]')
      .map((_, el) => $(el).attr("content")?.trim() || "")
      .get()
      .filter(Boolean);

    const dateStr = $('meta[name="citation_date"]').attr("content")?.trim() || "";
    const yearMatch = dateStr.match(/\b(19|20)\d{2}\b/);
    const year = yearMatch ? parseInt(yearMatch[0], 10) : new Date().getFullYear();

    const metaAbs = $('meta[name="citation_abstract"]').attr("content")?.trim();
    const blockAbs = $("blockquote.abstract")
      .first()
      .text()
      .replace(/^Abstract:\s*/i, "")
      .trim();
    const abstract = cleanAbstract(metaAbs || blockAbs || "");

    const comment = $("td.tablecell.comments").first().text().replace(/\s+/g, " ").trim();

    return {
      arxivId: cleanId,
      title,
      authors,
      year: Number.isFinite(year) ? year : new Date().getFullYear(),
      abstract,
      pdfUrl: `https://arxiv.org/pdf/${cleanId}.pdf`,
      comment: comment || undefined,
    };
  } catch {
    return null;
  }
}

export async function fetchArxivMetadata(arxivId: string): Promise<ArxivMeta> {
  const cleanId = arxivId.replace(/v\d+$/i, "");

  // 1. Primary: fast arXiv CDN /abs/ page (avoids export.arxiv.org API 429 rate limits!)
  const fromAbs = await fetchArxivMetadataFromAbsPage(cleanId);
  if (fromAbs) {
    return fromAbs;
  }

  // 2. Fallback: official export.arxiv.org Atom API
  const res = await fetch(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(cleanId)}`, {
    headers: { "User-Agent": "PaperCompass/0.1 (research-reader)" },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`arXiv returned ${res.status} — please wait a few seconds and retry.`);
  }
  const xml = await res.text();
  const $ = cheerio.load(xml, { xmlMode: true });
  const entry = $("entry").first();
  if (!entry.length) {
    throw new Error(`Paper ${arxivId} not found on arXiv`);
  }
  const title = entry.find("title").first().text().replace(/\s+/g, " ").trim();
  const abstract = cleanAbstract(entry.find("summary").first().text());
  const published = entry.find("published").first().text().trim();
  const year = published ? parseInt(published.slice(0, 4), 10) : new Date().getFullYear();
  const authors = entry
    .find("author > name")
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);
  const comment = entry.find("arxiv\\:comment, comment").first().text().replace(/\s+/g, " ").trim();

  return {
    arxivId: cleanId,
    title: title || `arXiv:${cleanId}`,
    authors,
    year: Number.isFinite(year) ? year : new Date().getFullYear(),
    abstract,
    pdfUrl: `https://arxiv.org/pdf/${cleanId}.pdf`,
    comment: comment || undefined,
  };
}

function resolveUrl(base: string, maybeRelative: string | undefined): string | undefined {
  if (!maybeRelative) return undefined;
  if (maybeRelative.startsWith("data:")) return undefined;
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return undefined;
  }
}

// Convert <math alttext="..."> elements inside a cloned Cheerio node into clean [[MATH:...]] markers
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function replaceMathWithMarkers($: cheerio.CheerioAPI, $node: cheerio.Cheerio<any>): void {
  $node.find("math").each((_, mEl) => {
    const alt = $(mEl).attr("alttext")?.trim();
    if (alt) {
      $(mEl).replaceWith(` [[MATH:${alt}]] `);
    } else {
      const txt = cleanText($(mEl).text());
      if (txt) $(mEl).replaceWith(` ${txt} `);
    }
  });
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, " ").replace(/\u00a0/g, " ").trim();
}

function extractTitleFromRawBib(raw: string): { title: string; year?: number; authors?: string } {
  const yearMatch = raw.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? parseInt(yearMatch[0], 10) : undefined;
  const quoted = raw.match(/[“"]([^”"]{10,200})[”"]/);
  if (quoted) {
    return { title: quoted[1].trim(), year };
  }
  // Heuristic: split on periods after author list
  const cleaned = raw.replace(/^\[?\d+\]?\s*/, "").trim();
  const parts = cleaned.split(/\.\s+/).filter((p) => p.length > 4);
  if (parts.length >= 2) {
    const authors = parts[0].slice(0, 120);
    const candidate = parts[1].length > 12 ? parts[1] : parts[2] || parts[0];
    return { title: candidate.slice(0, 200), authors, year };
  }
  return { title: cleaned.slice(0, 180), year };
}

function detectAcronyms(sections: PaperSection[]): AcronymEntry[] {
  const found = new Map<string, AcronymEntry>();
  const regex = /\b([A-Z][a-zA-Z0-9\-]+(?:\s+[A-Za-z][a-zA-Z0-9\-]+){1,6})\s*\(([A-Z][A-Z0-9\-]{1,10})\)/g;
  for (const sec of sections) {
    for (const p of sec.paragraphs) {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(p.text)) !== null) {
        const expansion = match[1].trim();
        const term = match[2].trim();
        if (found.has(term) || term.length < 2) continue;
        // Sanity check: first letter of term should match first letter of at least one word in expansion
        const words = expansion.split(/[\s\-]+/);
        const initials = words.map((w) => w[0]?.toUpperCase() || "").join("");
        if (initials.includes(term[0]) && words.length >= 2 && words.length <= 7) {
          found.set(term, {
            term,
            expansion,
            sectionId: sec.id,
            paragraphId: p.id,
          });
        }
      }
    }
  }
  return Array.from(found.values()).slice(0, 40);
}

function detectBenchmarks(abstract: string, sections: PaperSection[]): string[] {
  const full = [abstract, ...sections.flatMap((s) => s.paragraphs.map((p) => p.text))].join(" ");
  const found: string[] = [];
  for (const b of KNOWN_BENCHMARKS) {
    const escaped = b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`\\b${escaped}\\b`, "i");
    if (rx.test(full)) {
      found.push(b);
    }
  }
  return found;
}

function parseLaTeXMLHtml(
  html: string,
  pageUrl: string
): {
  sections: PaperSection[];
  figures: PaperFigure[];
  references: Record<string, CitationRef>;
} {
  const $ = cheerio.load(html);
  const baseTagHref = $("base[href]").first().attr("href");
  const baseUrl = baseTagHref ? resolveUrl(pageUrl, baseTagHref) || pageUrl : pageUrl;
  const references: Record<string, CitationRef> = {};
  const idToRefKey = new Map<string, string>();

  // 1. Parse bibliography items first so inline citations map cleanly
  let refIdx = 1;
  $("li.ltx_bibitem, .ltx_bibliography li").each((_, el) => {
    const $el = $(el);
    const domId = $el.attr("id") || `bib-${refIdx}`;
    const tagText = cleanText($el.find(".ltx_tag_bibitem, .ltx_tag").first().text()).replace(
      /^\[|\]$/g,
      ""
    );
    const clone = $el.clone();
    clone.find(".ltx_tag_bibitem, .ltx_tag").remove();
    const rawText = cleanText(clone.text());
    if (!rawText || rawText.length < 10) return;

    const numStr = /^\d+$/.test(tagText) ? tagText : String(refIdx);
    const refKey = domId;
    idToRefKey.set(domId, refKey);
    idToRefKey.set(`#${domId}`, refKey);

    const parsed = extractTitleFromRawBib(rawText);
    const link = $el.find("a[href]").first().attr("href");
    const arxivMatch = rawText.match(/arXiv:([0-9]{4}\.[0-9]{4,5})/i);

    references[refKey] = {
      key: refKey,
      number: tagText || numStr,
      rawText,
      title: parsed.title,
      authors: parsed.authors,
      year: parsed.year,
      url: link && link.startsWith("http") ? link : arxivMatch ? `https://arxiv.org/abs/${arxivMatch[1]}` : undefined,
      arxivId: arxivMatch ? arxivMatch[1] : undefined,
      source: "paper",
    };
    refIdx++;
  });

  // 2. Parse figures and tables
  const figures: PaperFigure[] = [];
  let figCounter = 1;
  let tabCounter = 1;

  $("figure.ltx_figure, figure.ltx_table").each((_, el) => {
    const $el = $(el);
    // Collect all image and SVG <object data="..."> URLs (arXiv HTML uses <object type="image/svg+xml" data="..."> for vector figures!)
    const rawMediaUrls: string[] = [];
    $el.find("img[src], object[data]").each((__, mediaEl) => {
      const $m = $(mediaEl);
      const rawSrc = mediaEl.tagName?.toLowerCase() === "object" ? $m.attr("data") : $m.attr("src");
      const resolved = resolveUrl(baseUrl, rawSrc);
      if (resolved && !rawMediaUrls.includes(resolved)) {
        rawMediaUrls.push(resolved);
      }
    });

    const isTable =
      $el.hasClass("ltx_table") ||
      ($el.find("table.ltx_tabular, table").length > 0 && rawMediaUrls.length === 0);
    const capClone = $el.find("figcaption").clone();
    replaceMathWithMarkers($, capClone);
    const caption = cleanText(capClone.text());
    // Attach to top-level ltx_section / ltx_appendix so inline section rendering matches cleanly
    const parentSecId =
      $el.closest("section.ltx_section, section.ltx_appendix").attr("id") || undefined;

    if (!isTable) {
      if (rawMediaUrls.length === 0 && !caption) return;
      const labelMatch = caption.match(/^(Fig(?:ure)?\.?\s*\d+[a-z]?)/i);
      const label = labelMatch ? labelMatch[1] : `Figure ${figCounter}`;
      figures.push({
        id: $el.attr("id") || `fig-${figCounter}`,
        label,
        caption: caption || label,
        imageUrl: rawMediaUrls[0],
        imageUrls: rawMediaUrls.length > 0 ? rawMediaUrls : undefined,
        sectionId: parentSecId,
        kind: "figure",
      });
      figCounter++;
    } else {
      const table = $el.find("table").first();
      if (!table.length && !caption) return;
      // Strip heavy inline styles from table HTML so it respects our warm paper theme
      const cleanTable = table.clone();
      cleanTable.find("*").removeAttr("style");
      cleanTable.removeAttr("style");
      const tableHtml = cleanTable.length ? $.html(cleanTable) : undefined;
      const labelMatch = caption.match(/^(Tab(?:le)?\.?\s*[IVX\d]+)/i);
      const label = labelMatch ? labelMatch[1] : `Table ${tabCounter}`;
      figures.push({
        id: $el.attr("id") || `tab-${tabCounter}`,
        label,
        caption: caption || label,
        tableHtml: tableHtml && tableHtml.length < 40000 ? tableHtml : undefined,
        sectionId: parentSecId,
        kind: "table",
      });
      tabCounter++;
    }
  });

  // 3. Parse sections & paragraphs
  const sections: PaperSection[] = [];
  let secCounter = 0;

  $("section.ltx_section, section.ltx_appendix").each((_, secEl) => {
    const $sec = $(secEl);
    // Skip bibliography section
    if ($sec.hasClass("ltx_bibliography")) return;

    const headingEl = $sec.children("h2, h3, .ltx_title_section, .ltx_title_appendix").first();
    const rawHeading = cleanText(headingEl.text());
    if (!rawHeading || /^references$/i.test(rawHeading)) return;

    const numMatch = rawHeading.match(/^([A-Z0-9]+(?:\.[0-9]+)*)\.?\s+(.*)$/);
    const secNumber = numMatch ? numMatch[1] : String(++secCounter);
    const secTitle = numMatch ? numMatch[2] : rawHeading;
    const secId = $sec.attr("id") || `sec-${secCounter || sections.length + 1}`;
    const isRelatedWork = /related\s+work|prior\s+work|background|literature/i.test(secTitle);

    const paragraphs: PaperParagraph[] = [];
    let pIdx = 1;

    // Collect paragraphs and subsections inside this top-level section
    $sec
      .find("div.ltx_para > p.ltx_p, section.ltx_subsection > h3, section.ltx_subsubsection > h4, table.ltx_equation, div.ltx_equation")
      .each((__, node) => {
        const $node = $(node);
        // Ignore paragraphs inside figures/tables/footnotes
        if ($node.closest("figure, figcaption, .ltx_note_content").length > 0) return;

        const tag = node.tagName?.toLowerCase();
        if (tag === "h3" || tag === "h4") {
          const subHeading = cleanText($node.text());
          if (subHeading) {
            paragraphs.push({
              id: `${secId}-sub-${pIdx++}`,
              text: `### ${subHeading}`,
              citations: [],
            });
          }
          return;
        }

        if ($node.hasClass("ltx_equation")) {
          const eqClone = $node.clone();
          const mathAlts = eqClone
            .find("math")
            .map((___, mEl) => $(mEl).attr("alttext")?.trim())
            .get()
            .filter(Boolean);
          const tagText = cleanText(eqClone.find(".ltx_tag_equation").first().text());
          const eqNum = tagText || cleanText(eqClone.find(".ltx_eqn_eqno").first().text());
          const eqText =
            mathAlts.length > 0
              ? `${mathAlts.join(" \\quad ")}${eqNum ? ` \\quad \\text{${eqNum}}` : ""}`
              : cleanText(eqClone.text());
          if (eqText && eqText.length > 2) {
            paragraphs.push({
              id: `${secId}-eq-${pIdx++}`,
              text: eqText,
              citations: [],
              isEquation: true,
            });
          }
          return;
        }

        // Regular paragraph: extract inline citation links and [[MATH:...]] markers cleanly
        const citations = new Set<string>();
        const cloned = $node.clone();
        cloned.find("a.ltx_ref[href^='#']").each((___, aEl) => {
          const href = $(aEl).attr("href") || "";
          const refKey = idToRefKey.get(href) || idToRefKey.get(href.slice(1));
          if (refKey && references[refKey]) {
            citations.add(refKey);
            const label = references[refKey].number;
            $(aEl).replaceWith(`[[CITE:${refKey}:${label}]]`);
          }
        });

        replaceMathWithMarkers($, cloned);

        const text = cleanText(cloned.text());
        if (text.length < 15) return;

        paragraphs.push({
          id: `${secId}-p${pIdx++}`,
          text,
          citations: Array.from(citations),
        });
      });

    if (paragraphs.length > 0) {
      sections.push({
        id: secId,
        number: secNumber,
        title: secTitle,
        level: 2,
        isRelatedWork,
        paragraphs,
      });
    }
  });

  return { sections, figures, references };
}

export async function ingestArxivPaper(
  arxivInput: string,
  topicId: string
): Promise<PaperRecord> {
  const arxivId = normalizeArxivId(arxivInput);
  if (!arxivId) {
    throw new Error("Please enter a valid arXiv ID or URL (e.g., 2403.05582 or https://arxiv.org/abs/2403.05582)");
  }

  const meta = await fetchArxivMetadata(arxivId);
  const candidates: Array<{ url: string; sourceType: "arxiv-html" | "ar5iv" }> = [
    { url: `https://arxiv.org/html/${meta.arxivId}`, sourceType: "arxiv-html" },
    { url: `https://ar5iv.labs.arxiv.org/html/${meta.arxivId}`, sourceType: "ar5iv" },
  ];

  let sections: PaperSection[] = [];
  let figures: PaperFigure[] = [];
  let references: Record<string, CitationRef> = {};
  let htmlUrl: string | undefined;
  let sourceType: "arxiv-html" | "ar5iv" | "pdf-meta" = "pdf-meta";

  for (const cand of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const res = await fetch(cand.url, {
        headers: { "User-Agent": "PaperCompass/0.1 (research-reader)" },
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const html = await res.text();
      if (html.length < 3000 || /No HTML available/i.test(html)) continue;
      // Preserve exact finalUrl (no artificial trailing slash!) so arXiv's `2309.04573v2/fig.png` resolves to `/html/2309.04573v2/fig.png`
      const finalUrl = res.url || cand.url;
      const parsed = parseLaTeXMLHtml(html, finalUrl);
      if (parsed.sections.length >= 2) {
        sections = parsed.sections;
        figures = parsed.figures;
        references = parsed.references;
        htmlUrl = finalUrl;
        sourceType = cand.sourceType;
        break;
      }
    } catch {
      // Fall through to next candidate
    }
  }

  // Fallback if neither HTML source was available: still provide abstract + PDF toggle cleanly
  if (sections.length === 0) {
    sections = [
      {
        id: "sec-abstract",
        number: "0",
        title: "Abstract (Full PDF Available via Toggle)",
        level: 2,
        paragraphs: [
          {
            id: "sec-abstract-p1",
            text: meta.abstract,
            citations: [],
          },
        ],
      },
    ];
  }

  const acronyms = detectAcronyms(sections);
  const benchmarksDetected = detectBenchmarks(meta.abstract, sections);

  // Try extracting clean venue from arXiv comment (ignore admin notes)
  const venueMatch = meta.comment?.match(
    /\b(CVPR|ICCV|ECCV|NeurIPS|ICLR|ICML|WACV|AAAI|TPAMI|TIP|IJCV|TGRS|BMVC)(?:\s+Findings)?(?:\s+20\d{2})?/i
  );

  return {
    id: `arxiv-${meta.arxivId.replace(/[^\w\-]/g, "_")}`,
    topicId,
    arxivId: meta.arxivId,
    title: meta.title,
    authors: meta.authors,
    year: meta.year,
    venue: venueMatch ? venueMatch[0] : undefined,
    abstract: meta.abstract,
    pdfUrl: meta.pdfUrl,
    htmlUrl,
    sourceType,
    createdAt: new Date().toISOString(),
    sections,
    figures,
    references,
    acronyms,
    benchmarksDetected,
    userNotes: {
      takeaway: "",
      tags: benchmarksDetected.slice(0, 4),
      readPass: 0,
      matrixOverrides: {},
    },
  };
}
