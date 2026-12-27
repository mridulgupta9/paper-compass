import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { extractText, getMeta } from "unpdf";
import { isSupabaseConfigured } from "./store";
import { getSupabaseUserSession } from "./supabase/server";
import type {
  AcronymEntry,
  CitationRef,
  PaperParagraph,
  PaperRecord,
  PaperSection,
} from "./types";

const PDF_DIR = path.join(process.cwd(), ".data", "pdfs");

const BENCHMARK_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "MIST", regex: /\bMIST(?:-Hard)?\b/ },
  { label: "NUDT-MIRSDT", regex: /\bNUDT-?MIRSDT\b/i },
  { label: "NUDT-SIRST", regex: /\bNUDT-?SIRST\b/i },
  { label: "IRSTD-1K", regex: /\bIRSTD-?1K\b/i },
  { label: "NUAA-SIRST", regex: /\bNUAA-?SIRST\b/i },
  { label: "ITSDT-15K", regex: /\bITSDT-?15K\b/i },
  { label: "IRSatVideo-LEO", regex: /\bIRSatVideo-?LEO\b/i },
  { label: "ACDC", regex: /\bACDC\b/ },
  { label: "Cityscapes", regex: /\bCityscapes(?:-C)?\b/i },
  { label: "SMIYC", regex: /\b(?:SMIYC|SegmentMeIfYouCan|RoadAnomaly21|RoadObstacle21)\b/i },
  { label: "Fishyscapes", regex: /\bFishyscapes\b/i },
  { label: "Waymo Open", regex: /\bWaymo\s+Open\b/i },
  { label: "nuScenes", regex: /\bnuScenes\b/i },
  { label: "KITTI", regex: /\bKITTI\b/ },
  { label: "ImageNet-C", regex: /\bImageNet-C\b/i },
  { label: "COCO", regex: /\b(?:MS-?)?COCO\b/ },
];

export function sanitizePdfId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 96);
}

export async function savePdfBytes(paperId: string, bytes: Uint8Array): Promise<void> {
  const safeName = `${sanitizePdfId(paperId)}.pdf`;
  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) {
      throw new Error("Please sign in before uploading PDFs.");
    }
    const storagePath = `${session.user.id}/${safeName}`;
    const { error } = await session.supabase.storage
      .from("paper-pdfs")
      .upload(storagePath, bytes, {
        contentType: "application/pdf",
        upsert: true,
      });
    if (error) {
      throw new Error(`Supabase PDF storage upload failed: ${error.message}`);
    }
    return;
  }

  await fs.mkdir(PDF_DIR, { recursive: true });
  const filePath = path.join(PDF_DIR, safeName);
  await fs.writeFile(filePath, bytes);
}

export async function readPdfBytes(paperId: string): Promise<Buffer | null> {
  const safeName = `${sanitizePdfId(paperId)}.pdf`;
  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) return null;
    const storagePath = `${session.user.id}/${safeName}`;
    const { data, error } = await session.supabase.storage
      .from("paper-pdfs")
      .download(storagePath);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }

  try {
    const filePath = path.join(PDF_DIR, safeName);
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}

function cleanPdfLines(rawPages: string[]): string[] {
  const out: string[] = [];
  for (const page of rawPages) {
    const lines = page
      .replace(/\r\n/g, "\n")
      .replace(/\u0000/g, "")
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim());

    for (const line of lines) {
      if (!line) {
        out.push("");
        continue;
      }
      // Drop common running page numbers & IEEE/CVPR page headers/footers
      if (/^\d{1,3}$/.test(line)) continue;
      if (
        /^(?:IEEE TRANSACTIONS ON|AUTHORIZED LICENSED USE LIMITED|DIGITAL OBJECT IDENTIFIER|10\.1109\/|PROCEEDINGS OF THE IEEE|CVPR\s+\d{4}|ICCV\s+\d{4}|ECCV\s+\d{4})/i.test(
          line
        ) &&
        line.length < 130
      ) {
        continue;
      }
      out.push(line);
    }
    out.push("");
  }
  return out;
}

function isSectionHeading(line: string): { number: string; title: string } | null {
  if (line.length < 4 || line.length > 105) return null;
  if (/[.,;:!?]$/.test(line)) return null;

  // IEEE Roman numerals: "I. INTRODUCTION", "II. RELATED WORK", "III. PROPOSED METHOD"
  const roman = line.match(
    /^(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)\.?\s+([A-Z][A-Za-z0-9\s\-:&/()]{2,88})$/
  );
  if (roman) {
    const num = roman[1];
    const title = roman[2].trim();
    // Avoid false positives like "I propose..." or "I is the input"
    if (num === "I" && /^[A-Z][a-z]+(\s+[a-z]+){2,}/.test(title)) return null;
    if (/^(INTRODUCTION|RELATED WORK|BACKGROUND|PRELIMINARIES|METHOD|METHODOLOGY|PROPOSED|FRAMEWORK|APPROACH|DATASET|BENCHMARK|EXPERIMENTS|EXPERIMENTAL|RESULTS|ABLATION|DISCUSSION|LIMITATIONS|CONCLUSION|CONCLUSIONS|REFERENCES|ACKNOWLEDG)/i.test(title) || title === title.toUpperCase()) {
      return { number: num, title: toTitleCaseIfAllCaps(title) };
    }
  }

  // Arabic numerals: "1. Introduction", "2 Related Work", "3. Method"
  const arabic = line.match(
    /^(\d{1,2})\.?\s+([A-Z][A-Za-z0-9\s\-:&/()]{2,88})$/
  );
  if (arabic) {
    const num = Number(arabic[1]);
    const title = arabic[2].trim();
    if (num >= 1 && num <= 15 && !/^\d/.test(title)) {
      const wordCount = title.split(/\s+/).length;
      if (wordCount <= 10) {
        return { number: String(num), title: toTitleCaseIfAllCaps(title) };
      }
    }
  }

  // Unnumbered major headings
  if (/^(REFERENCES|BIBLIOGRAPHY|CONCLUSION|CONCLUSIONS|ACKNOWLEDGMENT|ACKNOWLEDGMENTS)$/i.test(line)) {
    return { number: "R", title: toTitleCaseIfAllCaps(line) };
  }

  return null;
}

function toTitleCaseIfAllCaps(s: string): string {
  if (s === s.toUpperCase() && /[A-Z]{4,}/.test(s)) {
    return s
      .toLowerCase()
      .replace(/\b([a-z])/g, (m) => m.toUpperCase())
      .replace(/\b(Of|And|In|For|The|To|With|On|Via|A|An)\b/g, (m) => m.toLowerCase())
      .replace(/^([a-z])/, (m) => m.toUpperCase());
  }
  return s;
}

function joinWrappedLinesIntoParagraphs(lines: string[]): string[] {
  const paras: string[] = [];
  let buf = "";

  const flush = () => {
    const cleaned = buf.replace(/\s+/g, " ").trim();
    if (cleaned.length >= 20) {
      paras.push(cleaned);
    }
    buf = "";
  };

  for (const line of lines) {
    if (!line) {
      flush();
      continue;
    }

    // Subheading detection (e.g. "A. Shifted Neighborhood Compensation Block" or "3.1. Overview")
    const isSub =
      (/^([A-H]\.|[0-9]+\.[0-9]+\.?)\s+[A-Z]/.test(line) &&
        line.length < 95 &&
        !/[.!?]$/.test(line)) ||
      (line.length < 75 && /^[A-Z][A-Za-z0-9\s\-:()]+:$/.test(line));

    if (isSub) {
      flush();
      paras.push(`### ${line.replace(/:$/, "")}`);
      continue;
    }

    if (!buf) {
      buf = line;
    } else if (buf.endsWith("-") && /^[a-z]/.test(line)) {
      // De-hyphenate wrapped words ("detec-" + "tion" -> "detection")
      buf = buf.slice(0, -1) + line;
    } else {
      // If buffer already looks like a full paragraph ending cleanly and next line starts fresh
      const endsSentence = /[.!?]["”')\]]*$/.test(buf);
      if (buf.length > 520 && endsSentence && /^[A-Z]/.test(line)) {
        flush();
        buf = line;
      } else {
        buf += " " + line;
      }
    }
  }
  flush();
  return paras;
}

function parseReferencesSection(lines: string[]): Record<string, CitationRef> {
  const refs: Record<string, CitationRef> = {};
  const joined = lines.join("\n");

  // Match IEEE / CVPR numbered entries: [1] Author..., "Title," Venue, Year.
  const entries = joined.split(/(?=\[\d{1,3}\]\s+)/);
  for (const rawEntry of entries) {
    const m = rawEntry.trim().match(/^\[(\d{1,3})\]\s+([\s\S]+)$/);
    if (!m) continue;
    const num = m[1];
    const body = m[2].replace(/\s+/g, " ").trim();
    if (body.length < 15) continue;

    const key = `ref-${num}`;
    const yearMatch = body.match(/\b(19\d{2}|20[0-2]\d)\b/);
    const quotedTitle = body.match(/[“"]([^”"]{10,200})[”"]/);
    let title = quotedTitle ? quotedTitle[1].replace(/[,.]\s*$/, "").trim() : "";
    if (!title) {
      const parts = body.split(/\.\s+/);
      title = (parts[1] || parts[0] || body).slice(0, 160).trim();
    }
    const authors = quotedTitle
      ? body.slice(0, body.indexOf(quotedTitle[0])).replace(/[,\s]+$/, "").trim()
      : body.split(/\.\s+/)[0]?.slice(0, 120);

    const arxivMatch = body.match(/arXiv[:\s]+(\d{4}\.\d{4,5})/i);

    refs[key] = {
      key,
      number: num,
      rawText: body.slice(0, 400),
      title,
      authors: authors || undefined,
      year: yearMatch ? Number(yearMatch[1]) : undefined,
      arxivId: arxivMatch ? arxivMatch[1] : undefined,
      url: arxivMatch ? `https://arxiv.org/abs/${arxivMatch[1]}` : undefined,
      source: "paper",
    };
  }

  return refs;
}

function linkInlineCitations(
  text: string,
  references: Record<string, CitationRef>
): { text: string; citations: string[] } {
  const found = new Set<string>();
  const linked = text.replace(/\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\]/g, (full, inner: string) => {
    const nums = inner
      .split(/\s*,\s*/)
      .flatMap((tok) => {
        const range = tok.match(/^(\d{1,3})\s*[–-]\s*(\d{1,3})$/);
        if (range) {
          const a = Number(range[1]);
          const b = Number(range[2]);
          if (b >= a && b - a <= 6) {
            return Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
          }
        }
        return [tok.trim()];
      })
      .filter((n) => /^\d{1,3}$/.test(n));

    if (nums.length === 0) return full;
    const pills: string[] = [];
    let anyMatched = false;
    for (const n of nums) {
      const key = `ref-${n}`;
      if (references[key]) {
        found.add(key);
        pills.push(`[[CITE:${key}:${n}]]`);
        anyMatched = true;
      } else {
        pills.push(`[${n}]`);
      }
    }
    return anyMatched ? pills.join("") : full;
  });

  return { text: linked, citations: Array.from(found) };
}

function extractAcronyms(sections: PaperSection[]): AcronymEntry[] {
  const map = new Map<string, AcronymEntry>();
  const rx = /\b([A-Z][a-zA-Z0-9\-]+(?:\s+[A-Za-z0-9\-]+){1,6})\s*\(([A-Z][A-Z0-9\-]{1,12})\)/g;
  for (const sec of sections) {
    for (const p of sec.paragraphs) {
      if (p.text.startsWith("### ")) continue;
      let m: RegExpExecArray | null;
      rx.lastIndex = 0;
      while ((m = rx.exec(p.text)) !== null) {
        const expansion = m[1].trim();
        const term = m[2].trim();
        if (term.length >= 2 && term.length <= 12 && !map.has(term) && expansion.length <= 90) {
          map.set(term, { term, expansion, sectionId: sec.id, paragraphId: p.id });
        }
      }
    }
  }
  return Array.from(map.values()).slice(0, 35);
}

export async function extractPdfPaperRecord(opts: {
  bytes: Uint8Array;
  fileName: string;
  topicId: string;
  sourceUrl?: string;
  titleOverride?: string;
}): Promise<PaperRecord> {
  const headerStr = Buffer.from(opts.bytes.slice(0, 8)).toString("latin1");
  if (!headerStr.startsWith("%PDF-")) {
    throw new Error(
      "File does not appear to be a valid PDF (if you pasted a link, it may be a paywalled webpage — download the PDF and use Upload PDF instead)."
    );
  }

  const hash = crypto.createHash("sha1").update(opts.bytes.slice(0, 65536)).digest("hex").slice(0, 12);
  const paperId = `pdf-${hash}`;

  // Save PDF bytes to .data/pdfs/ so the embedded Original PDF viewer works on laptop & phone!
  await savePdfBytes(paperId, opts.bytes);

  const [{ text: rawPages }, meta] = await Promise.all([
    extractText(new Uint8Array(opts.bytes), { mergePages: false }),
    getMeta(new Uint8Array(opts.bytes)).catch(() => ({ info: {} as Record<string, unknown> })),
  ]);

  const pages = Array.isArray(rawPages) ? rawPages : [String(rawPages || "")];
  const lines = cleanPdfLines(pages);
  const fullText = lines.join("\n");

  if (fullText.replace(/\s+/g, "").length < 200) {
    throw new Error(
      "Could not extract text from this PDF (it may be a scanned image-only PDF without an embedded text layer)."
    );
  }

  // Determine Title (prefer explicit override -> PDF Info title if clean -> top lines of Page 1)
  const infoTitle =
    typeof meta?.info?.Title === "string" &&
    meta.info.Title.trim().length > 8 &&
    !/^(untitled|microsoft word|latex|arxiv|document)/i.test(meta.info.Title.trim())
      ? meta.info.Title.trim()
      : "";

  const firstPageLines = lines.slice(0, 35).filter(Boolean);
  let guessedTitle = opts.titleOverride?.trim() || infoTitle;
  if (!guessedTitle) {
    const titleCandidates: string[] = [];
    for (const l of firstPageLines) {
      if (/^(abstract|index terms|keywords|i\.\s+introduction|1\.?\s+introduction)/i.test(l)) break;
      if (l.length > 12 && !/@/.test(l) && !/university|institute|department|laboratory/i.test(l)) {
        titleCandidates.push(l);
        if (titleCandidates.join(" ").length > 75 || titleCandidates.length >= 2) break;
      }
    }
    guessedTitle =
      titleCandidates.join(" ").trim() ||
      opts.fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim() ||
      "Uploaded PDF Paper";
  }

  // Extract Year & Authors
  const infoAuthor = typeof meta?.info?.Author === "string" ? meta.info.Author.trim() : "";
  const authors = infoAuthor
    ? infoAuthor.split(/[,;]+/).map((a) => a.trim()).filter(Boolean).slice(0, 12)
    : [];
  const yearMatch = fullText.slice(0, 3500).match(/\b(201\d|202[0-6])\b/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();

  // Split into preamble (Abstract), main sections, and references
  let abstractLines: string[] = [];
  let inAbstract = false;
  let inRefs = false;
  const refLines: string[] = [];
  const rawSections: Array<{ number: string; title: string; lines: string[] }> = [];
  let currentSec: { number: string; title: string; lines: string[] } | null = null;

  for (const line of lines) {
    if (!inRefs) {
      const heading = isSectionHeading(line);
      if (heading) {
        if (/^(references|bibliography)$/i.test(heading.title)) {
          inRefs = true;
          inAbstract = false;
          continue;
        }
        inAbstract = false;
        currentSec = { number: heading.number, title: heading.title, lines: [] };
        rawSections.push(currentSec);
        continue;
      }

      if (!currentSec && /^abstract\b/i.test(line)) {
        inAbstract = true;
        const rest = line.replace(/^abstract[\s—:\-.]*/i, "").trim();
        if (rest) abstractLines.push(rest);
        continue;
      }

      if (inAbstract && /^(index terms|keywords)\b/i.test(line)) {
        inAbstract = false;
        continue;
      }

      if (inAbstract) {
        abstractLines.push(line);
      } else if (currentSec) {
        currentSec.lines.push(line);
      }
    } else {
      refLines.push(line);
    }
  }

  // Fallback if PDF lacked clean standard headings: chunk pages into readable sections
  if (rawSections.length === 0) {
    const pagesPerChunk = Math.max(1, Math.ceil(pages.length / 5));
    for (let i = 0; i < pages.length; i += pagesPerChunk) {
      const chunkPages = pages.slice(i, i + pagesPerChunk);
      const startP = i + 1;
      const endP = Math.min(pages.length, i + pagesPerChunk);
      rawSections.push({
        number: String(rawSections.length + 1),
        title: startP === endP ? `Page ${startP}` : `Pages ${startP}–${endP}`,
        lines: cleanPdfLines(chunkPages),
      });
    }
  }

  const references = parseReferencesSection(refLines);

  const sections: PaperSection[] = rawSections
    .map((rs, idx) => {
      const secId = `S${idx + 1}`;
      const rawParas = joinWrappedLinesIntoParagraphs(rs.lines);
      const paragraphs: PaperParagraph[] = rawParas.map((text, pIdx) => {
        if (text.startsWith("### ")) {
          return { id: `${secId}-p${pIdx + 1}`, text, citations: [] };
        }
        const linked = linkInlineCitations(text, references);
        return {
          id: `${secId}-p${pIdx + 1}`,
          text: linked.text,
          citations: linked.citations,
        };
      });

      return {
        id: secId,
        number: rs.number,
        title: rs.title,
        level: 1,
        isRelatedWork: /related\s+work|literature|prior\s+work|background/i.test(rs.title),
        paragraphs,
      };
    })
    .filter((s) => s.paragraphs.length > 0);

  const abstract =
    joinWrappedLinesIntoParagraphs(abstractLines).join(" ").slice(0, 2400) ||
    sections[0]?.paragraphs.find((p) => !p.text.startsWith("### "))?.text.slice(0, 900) ||
    "Abstract not detected — view the embedded Original PDF or full extracted text below.";

  const acronyms = extractAcronyms(sections);
  const benchmarksDetected = BENCHMARK_PATTERNS.filter((b) => b.regex.test(fullText)).map(
    (b) => b.label
  );

  // Detect venue hint (e.g. IEEE TIP / CVPR / TNNLS)
  let venue: string | undefined;
  const headSlice = fullText.slice(0, 2500);
  if (/transactions on image processing/i.test(headSlice)) venue = "IEEE TIP";
  else if (/transactions on neural networks/i.test(headSlice)) venue = "IEEE TNNLS";
  else if (/transactions on geoscience/i.test(headSlice)) venue = "IEEE TGRS";
  else if (/transactions on pattern analysis/i.test(headSlice)) venue = "IEEE TPAMI";
  else if (/\bCVPR\b/i.test(headSlice)) venue = "CVPR";
  else if (/\bICCV\b/i.test(headSlice)) venue = "ICCV";
  else if (/\bECCV\b/i.test(headSlice)) venue = "ECCV";
  else if (/\bWACV\b/i.test(headSlice)) venue = "WACV";
  else venue = "PDF Paper";

  return {
    id: paperId,
    topicId: opts.topicId,
    title: guessedTitle,
    authors: authors.length > 0 ? authors : ["PDF Authors (see Original PDF)"],
    year,
    venue,
    abstract,
    pdfUrl: `/api/pdfs/${paperId}`,
    htmlUrl: opts.sourceUrl,
    sourceType: "pdf-meta",
    createdAt: new Date().toISOString(),
    sections,
    figures: [],
    references,
    acronyms,
    benchmarksDetected,
    userNotes: {
      takeaway: "",
      tags: [],
      readPass: 0,
      matrixOverrides: {},
      annotations: [],
      highlightedParagraphIds: [],
    },
  };
}

export async function ingestPdfFromUrl(rawUrl: string, topicId: string): Promise<PaperRecord> {
  let targetUrl = rawUrl.trim();
  // Automatically rewrite OpenReview forum links to their direct free PDF endpoint!
  if (/openreview\.net\/forum\?id=/i.test(targetUrl)) {
    targetUrl = targetUrl.replace(/\/forum\?id=/i, "/pdf?id=");
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw new Error("Invalid URL. Paste an arXiv ID/URL, a free PDF link, or use Upload PDF.");
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("Only http:// and https:// PDF links are supported.");
  }

  const res = await fetch(targetUrl, {
    headers: {
      "User-Agent": "PaperCompass/1.0 (Academic Research Reader)",
      Accept: "application/pdf,*/*",
    },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(
      `Could not download PDF (${res.status}). If this paper is behind a paywall (e.g. IEEE Xplore), download the PDF locally and click Upload PDF.`
    );
  }

  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > 40 * 1024 * 1024) {
    throw new Error("PDF exceeds 40 MB limit.");
  }

  const fileName = decodeURIComponent(parsedUrl.pathname.split("/").pop() || "paper.pdf");
  return extractPdfPaperRecord({
    bytes: new Uint8Array(arrBuf),
    fileName,
    topicId,
    sourceUrl: targetUrl,
  });
}
