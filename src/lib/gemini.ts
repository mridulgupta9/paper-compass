import { enforceSafeFoldedParagraphs, splitVerbatimSentences } from "./digest";
import type {
  GroundedClaim,
  GroundedMatrixField,
  LineageNode,
  MatrixColumnDef,
  PaperAIAnalysis,
  PaperReadingDigest,
  PaperRecord,
  PaperSection,
  RelatedWorkGroup,
  SectionDigest,
  SuggestedComparison,
  SymbolEntry,
  VerificationStatus,
} from "./types";

function normalizeForMatch(text: string): string {
  return text
    .replace(/\[\[CITE:[^\]]+\]\]/g, " ")
    .replace(/\[\[MATH:([\s\S]*?)\]\]/g, " $1 ")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface QuoteMatch {
  verified: VerificationStatus;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
}

export function verifyQuoteInPaper(quote: string | undefined, sections: PaperSection[]): QuoteMatch {
  if (!quote || quote.trim().length < 12) {
    return { verified: "unverified" };
  }
  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 10) {
    return { verified: "unverified" };
  }

  // 1. Exact substring match check across all paragraphs
  for (const sec of sections) {
    for (const p of sec.paragraphs) {
      const normP = normalizeForMatch(p.text);
      if (normP.includes(normQuote)) {
        return {
          verified: "exact",
          sectionId: sec.id,
          paragraphId: p.id,
          sectionLabel: `§${sec.number} ${sec.title}`,
        };
      }
    }
  }

  // 2. Fuzzy token-overlap check (catches minor LaTeX symbol differences while still anchoring to exact paragraph)
  const qTokens = normQuote.split(" ").filter((t) => t.length > 2);
  if (qTokens.length < 4) {
    return { verified: "unverified" };
  }
  const qSet = new Set(qTokens);
  let bestScore = 0;
  let bestMatch: QuoteMatch = { verified: "unverified" };

  for (const sec of sections) {
    for (const p of sec.paragraphs) {
      const pTokens = new Set(normalizeForMatch(p.text).split(" ").filter((t) => t.length > 2));
      if (pTokens.size === 0) continue;
      let hits = 0;
      for (const t of qSet) {
        if (pTokens.has(t)) hits++;
      }
      const overlap = hits / qSet.size;
      if (overlap > bestScore) {
        bestScore = overlap;
        bestMatch = {
          verified: overlap >= 0.72 ? "fuzzy" : "unverified",
          sectionId: overlap >= 0.72 ? sec.id : undefined,
          paragraphId: overlap >= 0.72 ? p.id : undefined,
          sectionLabel: overlap >= 0.72 ? `§${sec.number} ${sec.title}` : undefined,
        };
      }
    }
  }

  return bestMatch;
}

function buildCompactPaperContext(paper: PaperRecord): string {
  const lines: string[] = [
    `TITLE: ${paper.title}`,
    `YEAR: ${paper.year}`,
    `VENUE: ${paper.venue || "arXiv preprint"}`,
    `ABSTRACT: ${paper.abstract}`,
    "",
    "SECTIONS:",
  ];

  // Prioritize Intro, Related Work, Method, Experiments/Limitations within ~48k chars
  let charBudget = 46000;
  for (const sec of paper.sections) {
    if (charBudget <= 0) break;
    const header = `\n## [§${sec.number}] ${sec.title} (sectionId=${sec.id})`;
    lines.push(header);
    charBudget -= header.length;
    for (const p of sec.paragraphs) {
      if (charBudget <= 0) break;
      const clean = p.text
        .replace(/\[\[CITE:([^:]+):([^\]]+)\]\]/g, "[$2|$1]")
        .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$");
      const row = `[${p.id}] ${clean}`;
      lines.push(row.slice(0, Math.min(row.length, charBudget)));
      charBudget -= row.length;
    }
  }

  const refEntries = Object.values(paper.references).slice(0, 60);
  if (refEntries.length > 0) {
    lines.push("\nREFERENCES (format: [number|refKey] title):");
    for (const r of refEntries) {
      lines.push(`[${r.number}|${r.key}] ${r.title} (${r.year ?? "n/a"})`);
    }
  }

  return lines.join("\n");
}

function repairJsonString(raw: string): string {
  return (
    raw
      // Remove leading commas right after [ or { (e.g. "[ , 1]" -> "[ 1]")
      .replace(/([\[{])\s*,+/g, "$1")
      // Collapse consecutive commas (", ," -> ",")
      .replace(/,\s*,+/g, ",")
      // Remove trailing commas before ] or }
      .replace(/,\s*([\]}])/g, "$1")
      // Escape stray single backslashes that aren't valid JSON escape sequences (common in LaTeX like \mathcal, \alpha, \sigma)
      .replace(/\\(?!["\\/bfnrtu])/g, "\\\\")
  );
}

/**
 * Repairs LaTeX commands whose first letter collided with a JSON control escape (\t, \b, \f, \r, \n)
 * if the LLM emitted single-escaped LaTeX like "\theta" instead of "\\theta".
 */
function repairLatexControlChars(s: string): string {
  return s
    .replace(/\t(heta|au|ilde|ext|imes|op|riangle|o\b)/g, "\\t$1")
    .replace(/\x08(eta|m\b|oldsymbol|ar|ig)/g, "\\b$1")
    .replace(/\f(rac|orall|lat)/g, "\\f$1")
    .replace(/\r(ho|ight|angle|m\b)/g, "\\r$1")
    .replace(/\n(abla|u\b|eq|ot\b|orm)/g, "\\n$1");
}

function extractJsonObject(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error("Gemini did not return valid JSON");
  }
  const slice = candidate.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    return JSON.parse(repairJsonString(slice));
  }
}

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

async function callGeminiOnce(
  apiKey: string,
  model: string,
  parts: GeminiPart[],
  jsonMode: boolean
): Promise<{ ok: true; text: string } | { ok: false; status: number; errText: string }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  // Note: Gemini 3.5 Flash-Lite rejects custom temperature/topP parameters — omit them for full compatibility!
  const generationConfig: Record<string, unknown> = {};
  if (jsonMode) {
    generationConfig.responseMimeType = "application/json";
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { ok: false, status: res.status, errText };
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  if (!text) {
    return { ok: false, status: 500, errText: "Empty response from Gemini API" };
  }
  return { ok: true, text };
}

const FAILOVER_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-flash-latest",
];

async function callGemini(
  apiKey: string,
  model: string,
  promptOrParts: string | GeminiPart[],
  jsonMode = true
): Promise<{ text: string; usedModel: string }> {
  const parts: GeminiPart[] =
    typeof promptOrParts === "string" ? [{ text: promptOrParts }] : promptOrParts;
  const candidates = Array.from(new Set([model, ...FAILOVER_MODELS]));
  let lastError = "Gemini API request failed";

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const attempt = await callGeminiOnce(apiKey, candidate, parts, jsonMode);
    if (attempt.ok) {
      return { text: attempt.text, usedModel: candidate };
    }

    lastError = `Gemini API error (${attempt.status} on ${candidate}): ${attempt.errText.slice(0, 220)}`;

    // Fail over automatically on 404 (retired), 429 (quota/RPM), or 503/500 (high demand spike)
    if (attempt.status === 404 || attempt.status === 429 || attempt.status >= 500) {
      const recMatch = attempt.errText.match(/models\/(gemini-[a-z0-9\.\-]+)/i);
      if (recMatch && !candidates.includes(recMatch[1])) {
        candidates.splice(i + 1, 0, recMatch[1]);
      }
      continue;
    }

    // Hard client error (400/401/403 bad key) — stop immediately
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

export async function analyzePaperWithGemini(
  paper: PaperRecord,
  apiKey: string,
  model = "gemini-3.5-flash-lite"
): Promise<PaperAIAnalysis> {
  const context = buildCompactPaperContext(paper);

  const prompt = `You are a rigorous computer vision research assistant. Analyze the paper below and return STRICT JSON ONLY.

CRITICAL GROUNDING RULE:
- For EVERY claim, Related-Work critique, lineage step, and matrix field, you MUST copy an EXACT VERBATIM substring (12-30 words) directly from the paper text below into the "quote" field (do NOT paraphrase quotes; omit bracketed citation markers like [14|bib14] if needed, or keep exact prose words).
- If a fact is not stated in the paper, write "Not reported in paper" and set quote to "".
- Never invent numbers, benchmarks, or citations.

Return JSON matching this exact shape:
{
  "triage": {
    "problem": { "text": "1-2 sentences on the exact failure mode / problem", "quote": "verbatim quote from paper" },
    "coreIdea": { "text": "1-2 sentences on the core technical mechanism", "quote": "verbatim quote from paper" },
    "keyResults": { "text": "concrete main quantitative results & benchmarks", "quote": "verbatim quote from paper" },
    "limitations": { "text": "honest limitations, assumptions, or failure modes", "quote": "verbatim quote from paper" },
    "computeCost": { "text": "backbone, trainable params, GPU/runtime cost if stated", "quote": "verbatim quote from paper" }
  },
  "relatedWorkGroups": [
    {
      "groupName": "Short taxonomy bucket name (e.g. Entropy-Based TTA)",
      "summary": "1 sentence explaining what unites this bucket",
      "entries": [
        {
          "refKey": "exact refKey from REFERENCES or empty string",
          "refLabel": "e.g. [14] CoTTA",
          "methodSummary": "short 1-line summary of prior work",
          "limitationCited": "exact limitation/difference stated by this paper",
          "priority": "core | skim | skip",
          "quote": "verbatim quote from Related Work or Intro supporting this"
        }
      ]
    }
  ],
  "lineage": [
    {
      "stage": 1,
      "label": "Short node label",
      "refKey": "optional refKey",
      "note": "How this stage evolved into the next",
      "quote": "verbatim quote from paper"
    }
  ],
  "matrixFields": {
    "backbone": { "value": "e.g. DINOv2 + Mask2Former", "quote": "verbatim quote" },
    "trainableParams": { "value": "e.g. Norm layers / Prompts only", "quote": "verbatim quote" },
    "datasets": { "value": "e.g. Cityscapes -> ACDC", "quote": "verbatim quote" },
    "handlesWeather": { "value": "Yes / Partial / No + 3-word reason", "quote": "verbatim quote" },
    "handlesOpenWorld": { "value": "Yes / Partial / No + 3-word reason", "quote": "verbatim quote" },
    "batchSize": { "value": "e.g. BS=1 online or Not reported", "quote": "verbatim quote" },
    "mainFailureMode": { "value": "short phrase", "quote": "verbatim quote" }
  },
  "suggestedComparisons": [
    {
      "title": "Actionable comparison title",
      "summary": "1-2 sentence question/contrast worth reading carefully",
      "targetRefKey": "optional refKey",
      "quote": "verbatim quote anchoring this comparison"
    }
  ]
}

Keep relatedWorkGroups to 2-4 crisp groups (max 4 entries per group), lineage to 3-5 steps, and suggestedComparisons to 3-4 sharp researcher questions.

PAPER CONTENT:
${context}`;

  const { text: rawText, usedModel } = await callGemini(apiKey, model, prompt, true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parsed = extractJsonObject(rawText) as any;

  const verifyClaim = (item?: { text?: string; quote?: string }): GroundedClaim => {
    const text = item?.text?.trim() || "Not reported in paper";
    const quote = item?.quote?.trim() || "";
    const match = verifyQuoteInPaper(quote, paper.sections);
    return {
      text,
      quote,
      sectionId: match.sectionId,
      paragraphId: match.paragraphId,
      sectionLabel: match.sectionLabel,
      verified: match.verified,
    };
  };

  const verifyField = (item?: { value?: string; quote?: string }): GroundedMatrixField => {
    const value = item?.value?.trim() || "—";
    const quote = item?.quote?.trim() || "";
    const match = verifyQuoteInPaper(quote, paper.sections);
    return {
      value,
      quote: quote || undefined,
      sectionId: match.sectionId,
      paragraphId: match.paragraphId,
      verified: quote ? match.verified : undefined,
    };
  };

  const relatedWorkGroups: RelatedWorkGroup[] = Array.isArray(parsed?.relatedWorkGroups)
    ? parsed.relatedWorkGroups.slice(0, 5).map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (g: any) => ({
          groupName: String(g?.groupName || "Prior Approaches"),
          summary: String(g?.summary || ""),
          entries: Array.isArray(g?.entries)
            ? g.entries.slice(0, 6).map(
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (e: any) => {
                  const quote = String(e?.quote || "").trim();
                  const match = verifyQuoteInPaper(quote, paper.sections);
                  const priority =
                    e?.priority === "core" || e?.priority === "skim" || e?.priority === "skip"
                      ? e.priority
                      : "skim";
                  return {
                    refKey: String(e?.refKey || ""),
                    refLabel: String(e?.refLabel || "Citation"),
                    methodSummary: String(e?.methodSummary || ""),
                    limitationCited: String(e?.limitationCited || ""),
                    priority,
                    quote,
                    sectionId: match.sectionId,
                    paragraphId: match.paragraphId,
                    sectionLabel: match.sectionLabel,
                    verified: match.verified,
                  };
                }
              )
            : [],
        })
      )
    : [];

  const lineage: LineageNode[] = Array.isArray(parsed?.lineage)
    ? parsed.lineage.slice(0, 6).map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (n: any, idx: number) => {
          const quote = String(n?.quote || "").trim();
          const match = verifyQuoteInPaper(quote, paper.sections);
          return {
            stage: Number(n?.stage) || idx + 1,
            label: String(n?.label || `Stage ${idx + 1}`),
            refKey: n?.refKey ? String(n.refKey) : undefined,
            note: String(n?.note || ""),
            quote: quote || undefined,
            sectionId: match.sectionId,
            paragraphId: match.paragraphId,
            verified: quote ? match.verified : undefined,
          };
        }
      )
    : [];

  const suggestedComparisons: SuggestedComparison[] = Array.isArray(parsed?.suggestedComparisons)
    ? parsed.suggestedComparisons.slice(0, 5).map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c: any, idx: number) => {
          const quote = String(c?.quote || "").trim();
          const match = verifyQuoteInPaper(quote, paper.sections);
          return {
            id: `ai-cmp-${paper.id}-${idx + 1}`,
            kind: "ai-clash",
            source: "ai",
            title: String(c?.title || "Method Comparison"),
            summary: String(c?.summary || ""),
            paperAId: paper.id,
            targetRefKey: c?.targetRefKey ? String(c.targetRefKey) : undefined,
            sectionId: match.sectionId,
            paragraphId: match.paragraphId,
            quote: quote || undefined,
            verified: quote ? match.verified : undefined,
          };
        }
      )
    : [];

  return {
    model: usedModel,
    analyzedAt: new Date().toISOString(),
    triage: {
      problem: verifyClaim(parsed?.triage?.problem),
      coreIdea: verifyClaim(parsed?.triage?.coreIdea),
      keyResults: verifyClaim(parsed?.triage?.keyResults),
      limitations: verifyClaim(parsed?.triage?.limitations),
      computeCost: verifyClaim(parsed?.triage?.computeCost),
    },
    relatedWorkGroups,
    lineage,
    matrixFields: {
      backbone: verifyField(parsed?.matrixFields?.backbone),
      trainableParams: verifyField(parsed?.matrixFields?.trainableParams),
      datasets: verifyField(parsed?.matrixFields?.datasets),
      handlesWeather: verifyField(parsed?.matrixFields?.handlesWeather),
      handlesOpenWorld: verifyField(parsed?.matrixFields?.handlesOpenWorld),
      batchSize: verifyField(parsed?.matrixFields?.batchSize),
      mainFailureMode: verifyField(parsed?.matrixFields?.mainFailureMode),
    },
    suggestedComparisons,
  };
}

export async function explainExcerptWithGemini(
  paperTitle: string,
  sectionLabel: string,
  excerpt: string,
  question: string,
  apiKey: string,
  model = "gemini-3.5-flash-lite",
  image?: { mimeType: string; data: string } | null,
  paperAbstract?: string,
  paperSymbols?: SymbolEntry[]
): Promise<{ answer: string; usedModel: string }> {
  const parts: GeminiPart[] = [];
  if (image) {
    parts.push({ inlineData: image });
  }
  const cleanExcerpt = excerpt
    .replace(/\[\[CITE:([^:]+):([^\]]+)\]\]/g, "[$2]")
    .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$");

  const symbolContext =
    paperSymbols && paperSymbols.length > 0
      ? `\nPAPER VARIABLE CHEAT SHEET (for notation context only):\n${paperSymbols
          .slice(0, 20)
          .map((s) => `- ${s.symbol}: ${s.meaning}`)
          .join("\n")}\n`
      : "";

  parts.push({
    text: `You are a concise, technically rigorous computer vision researcher explaining ${
      image ? "the figure/plot shown above and its caption" : "an excerpt"
    } from "${paperTitle}" (${sectionLabel}).
${
  paperAbstract
    ? `\nBRIEF PAPER ABSTRACT (context only):\n${paperAbstract.slice(0, 900)}\n`
    : ""
}${symbolContext}
${image ? "CAPTION / CONTEXT" : "EXCERPT"}:
"""
${cleanExcerpt.slice(0, 4500)}
"""

USER QUESTION: ${
      question ||
      (image
        ? "Walk through what this figure/plot actually shows (axes, modules, visual trends), unpack any jargon/symbols, and point out key assumptions or caveats."
        : "Explain this clearly in plain English, unpack any notation/jargon, and point out any hidden assumptions.")
    }

Format as crisp markdown bullets (under 220 words), use $...$ for math symbols, and stay strictly grounded in what is shown/stated above.`,
  });

  const { text, usedModel } = await callGemini(apiKey, model, parts, false);
  return { answer: text, usedModel };
}

export async function generateReadingDigestWithGemini(
  paper: PaperRecord,
  apiKey: string,
  model = "gemini-3.5-flash-lite"
): Promise<PaperReadingDigest> {
  // Build sentence-indexed context so Gemini can do 100% DELETE-ONLY verbatim trimming by returning ONLY IDs & indices!
  const lines: string[] = [
    `TITLE: ${paper.title}`,
    `YEAR: ${paper.year}`,
    "ABSTRACT (sentence-indexed):",
  ];
  const absSents = splitVerbatimSentences(paper.abstract);
  absSents.forEach((s, idx) => {
    const clean = s
      .replace(/\[\[CITE:([^:]+):([^\]]+)\]\]/g, "[$2]")
      .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$");
    lines.push(`  [A${idx}] ${clean}`);
  });

  let charBudget = 44000;
  lines.push("\nSECTIONS (paragraph ID + sentence indices [0], [1], ...):");
  for (const sec of paper.sections) {
    if (charBudget <= 0) break;
    const hdr = `\n## sectionId="${sec.id}" (§${sec.number} ${sec.title})`;
    lines.push(hdr);
    charBudget -= hdr.length;
    for (const p of sec.paragraphs) {
      if (charBudget <= 0) break;
      if (p.text.startsWith("### ")) {
        const sub = `  SUBHEADING: ${p.text.slice(4)}`;
        lines.push(sub);
        charBudget -= sub.length;
        continue;
      }
      if (p.isEquation) {
        const eq = `  [${p.id} EQ] ${p.text.replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$")}`;
        lines.push(eq.slice(0, Math.min(eq.length, charBudget)));
        charBudget -= eq.length;
        continue;
      }
      const sents = splitVerbatimSentences(p.text);
      const indexed = sents
        .map(
          (s, si) =>
            `[${si}] ${s
              .replace(/\[\[CITE:([^:]+):([^\]]+)\]\]/g, "[$2]")
              .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$")}`
        )
        .join(" ");
      const row = `  [${p.id}] ${indexed}`;
      lines.push(row.slice(0, Math.min(row.length, charBudget)));
      charBudget -= row.length;
    }
  }

  const context = lines.join("\n");
  const sectionList = paper.sections
    .map((s) => `- sectionId="${s.id}" -> §${s.number} ${s.title}`)
    .join("\n");

  const prompt = `You are a rigorous computer vision research editor building a DELETE-ONLY reading filter + Variable Cheat Sheet + section summaries for a paper.
Return STRICT JSON ONLY.

TASK 1 — DELETE-ONLY TRIMMING (NO REWRITING! Return ONLY paragraph IDs & sentence indices):
- "abstractKeepSentences": array of integer indices from [A0..An] to keep for a crisp verbatim trimmed abstract (keep ~40-60% load-bearing sentences).
- "foldedParagraphs": object mapping low-priority/filler/background/setup/repetitive paragraph IDs (e.g. "p-4") to a 2-4 word label of what was folded (e.g. "implementation setup", "paper outline", "extra baseline recap"). Fold at most 35-50% of paragraphs in any section, and NEVER fold all paragraphs of Related Work or any section (always keep at least half of each section unfolded!).
- "keepSentences": for EVERY multi-sentence prose paragraph across ALL sections, pick ONLY the 1 to 2 most load-bearing sentence indices (e.g. [0] or [0, 3]) — strictly <= 2 sentences per paragraph so Sentence-Trim is ultra-crisp!

TASK 2 — VARIABLE / SYMBOL CHEAT SHEET:
- "symbols": up to 24 key math variables, tensors, loss terms, hyperparameters, and domain terms used in the paper. Wrap math symbols in $...$ matching the paper's exact LaTeX (e.g. "$x_t$", "$\\theta_t$", "$\\mathcal{L}_{con}$", "$M_t$") so tapping any variable in the paper shows its meaning.

TASK 3 — PLAIN-ENGLISH SECTION SUMMARIES:
Cover these exact sectionId keys:
${sectionList}

Return JSON with this EXACT structure (valid strict JSON only — double-escape all LaTeX backslashes like "\\\\theta_t", "\\\\alpha", "\\\\mathcal{L}", and never leave empty slots or trailing commas in arrays):
{
  "abstractSkim": "1-2 plain-English sentences summarizing the paper",
  "abstractSummary": ["**Problem:** ...", "**Core Idea:** ...", "**Key Result:** ...", "**Catch:** ..."],
  "abstractKeepSentences": [0, 2],
  "foldedParagraphs": {
    "<paragraphId>": "2-4 word reason"
  },
  "keepSentences": {
    "<paragraphId>": [0, 2]
  },
  "sections": {
    "<exact sectionId>": {
      "skim": "1-2 crisp plain-English sentences",
      "summaryBullets": ["3 to 5 crisp bullets with **Bold Lead:**"],
      "keyTakeaway": "1 short line worth remembering"
    }
  },
  "symbols": [
    { "symbol": "$x_t$", "meaning": "Short plain-English definition" }
  ]
}

PAPER CONTENT:
${context}`;

  let usedModel = model;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let parsed: any = null;
  let lastParseErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const attemptModel = attempt === 0 ? model : FAILOVER_MODELS.find((m) => m !== usedModel) || model;
    const res = await callGemini(apiKey, attemptModel, prompt, true);
    usedModel = res.usedModel;
    try {
      parsed = extractJsonObject(res.text);
      break;
    } catch (err) {
      lastParseErr = err;
    }
  }
  if (!parsed) {
    throw lastParseErr instanceof Error ? lastParseErr : new Error("Could not parse reading guide JSON");
  }

  const sectionsMap: Record<string, SectionDigest> = {};
  const rawSecs = parsed?.sections && typeof parsed.sections === "object" ? parsed.sections : {};
  for (const sec of paper.sections) {
    const entry = rawSecs[sec.id] || rawSecs[`§${sec.number}`] || rawSecs[sec.title];
    if (entry && typeof entry === "object") {
      sectionsMap[sec.id] = {
        sectionId: sec.id,
        skim:
          typeof entry.skim === "string" && entry.skim.trim()
            ? repairLatexControlChars(entry.skim.trim())
            : "",
        summaryBullets: Array.isArray(entry.summaryBullets)
          ? entry.summaryBullets
              .map((b: unknown) => repairLatexControlChars(String(b || "").trim()))
              .filter(Boolean)
              .slice(0, 6)
          : [],
        keyTakeaway:
          typeof entry.keyTakeaway === "string" && entry.keyTakeaway.trim()
            ? repairLatexControlChars(entry.keyTakeaway.trim())
            : "",
      };
    }
  }

  // Sanitize delete-only trim maps strictly against real paper paragraph IDs & sentence counts
  const validParaMap = new Map<string, number>();
  for (const sec of paper.sections) {
    for (const p of sec.paragraphs) {
      if (!p.text.startsWith("### ") && !p.isEquation) {
        validParaMap.set(p.id, splitVerbatimSentences(p.text).length);
      }
    }
  }

  const foldedParagraphs: Record<string, string> = {};
  if (parsed?.foldedParagraphs && typeof parsed.foldedParagraphs === "object") {
    for (const [pid, reason] of Object.entries(parsed.foldedParagraphs)) {
      if (validParaMap.has(pid) && typeof reason === "string" && reason.trim()) {
        foldedParagraphs[pid] = reason.trim().slice(0, 48);
      }
    }
  }

  const keepSentences: Record<string, number[]> = {};
  if (parsed?.keepSentences && typeof parsed.keepSentences === "object") {
    for (const [pid, idxs] of Object.entries(parsed.keepSentences)) {
      const maxLen = validParaMap.get(pid);
      if (!maxLen || !Array.isArray(idxs)) continue;
      const cleanIdxs = Array.from(
        new Set(
          idxs
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 0 && n < maxLen)
        )
      ).sort((a, b) => a - b);
      if (cleanIdxs.length > 0) {
        keepSentences[pid] = cleanIdxs;
      }
    }
  }

  const abstractKeepSentences = Array.isArray(parsed?.abstractKeepSentences)
    ? Array.from(
        new Set(
          parsed.abstractKeepSentences
            .map((n: unknown) => Number(n))
            .filter((n: number) => Number.isInteger(n) && n >= 0 && n < absSents.length)
        )
      ).sort((a, b) => (a as number) - (b as number)) as number[]
    : undefined;

  const symbols: SymbolEntry[] = Array.isArray(parsed?.symbols)
    ? parsed.symbols
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((s: any) => ({
          symbol: repairLatexControlChars(String(s?.symbol || "").trim()),
          meaning: repairLatexControlChars(String(s?.meaning || "").trim()),
        }))
        .filter((s: SymbolEntry) => s.symbol && s.meaning)
        .slice(0, 24)
    : [];

  return {
    model: usedModel,
    generatedAt: new Date().toISOString(),
    abstractSkim:
      typeof parsed?.abstractSkim === "string" && parsed.abstractSkim.trim()
        ? repairLatexControlChars(parsed.abstractSkim.trim())
        : paper.abstract.slice(0, 260),
    abstractSummary: Array.isArray(parsed?.abstractSummary)
      ? parsed.abstractSummary
          .map((b: unknown) => repairLatexControlChars(String(b || "").trim()))
          .filter(Boolean)
          .slice(0, 5)
      : [],
    abstractKeepSentences:
      abstractKeepSentences && abstractKeepSentences.length > 0 ? abstractKeepSentences : undefined,
    foldedParagraphs: enforceSafeFoldedParagraphs(paper, foldedParagraphs),
    keepSentences,
    sections: sectionsMap,
    symbols,
  };
}

export interface MultimodalCompareInputItem {
  paperTitle: string;
  kind: string;
  title: string;
  content: string;
  tableText?: string;
  image?: { mimeType: string; data: string } | null;
}

export async function compareItemsWithGemini(
  items: MultimodalCompareInputItem[],
  question: string,
  apiKey: string,
  model = "gemini-3.5-flash-lite"
): Promise<{ answer: string; usedModel: string }> {
  const parts: GeminiPart[] = [];
  let imageCount = 0;

  parts.push({
    text: `You are a sharp, skeptical computer vision researcher comparing ${items.length} selected item(s) across research papers.

GROUNDING RULES:
- Cite which item supports each point using exact labels like **[Item 1: ...]** vs **[Item 2: ...]**.
- If something is not visible in the provided figures/tables/text, explicitly say "Not shown in provided items" — never guess or hallucinate metrics.
- Use clean Markdown bullets and inline LaTeX ($...$) for math symbols. Keep it crisp, high-signal, and under 380 words.

USER COMPARISON GOAL:
${question || "Compare key differences, tradeoffs, hidden assumptions, and failure modes across these items."}`,
  });

  items.forEach((item, idx) => {
    const cleanText = item.content
      .replace(/\[\[CITE:([^:]+):([^\]]+)\]\]/g, "[$2]")
      .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$")
      .slice(0, 2600);

    const header = `\n--- [Item ${idx + 1}: ${item.paperTitle} — ${item.title} (${item.kind})] ---\n${cleanText}${
      item.tableText ? `\nTABLE DATA:\n${item.tableText.slice(0, 2800)}` : ""
    }`;
    parts.push({ text: header });

    if (item.image && imageCount < 4) {
      parts.push({ inlineData: item.image });
      imageCount++;
    }
  });

  const { text, usedModel } = await callGemini(apiKey, model, parts, false);
  return { answer: text, usedModel };
}

export async function extractCustomMatrixRowWithGemini(
  paper: PaperRecord,
  tableName: string,
  columns: MatrixColumnDef[],
  apiKey: string,
  model = "gemini-3.5-flash-lite"
): Promise<{ cells: Record<string, GroundedMatrixField>; usedModel: string }> {
  const context = buildCompactPaperContext(paper);
  const colSpec = columns
    .map((c) => `- "${c.id}": ${c.label}${c.hint ? ` (${c.hint})` : ""}`)
    .join("\n");

  const prompt = `You are a rigorous computer vision research assistant filling ONE row of a comparison table titled "${tableName}".

CRITICAL GROUNDING RULE:
- Extract a concise value (2-14 words) for EACH column below strictly from the paper.
- For EVERY column, copy an EXACT VERBATIM substring (10-28 words) from the paper text into "quote" so our verifier can anchor it in the paper.
- If a column is not addressed in the paper, set "value" to "Not reported" and "quote" to "".

COLUMNS TO EXTRACT:
${colSpec}

Return STRICT JSON ONLY with this exact shape:
{
  "cells": {
    "<columnId>": { "value": "short answer", "quote": "exact verbatim quote from paper" }
  }
}

PAPER CONTENT:
${context}`;

  const { text: rawText, usedModel } = await callGemini(apiKey, model, prompt, true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parsed = extractJsonObject(rawText) as any;
  const rawCells = parsed?.cells && typeof parsed.cells === "object" ? parsed.cells : parsed || {};

  const verifiedCells: Record<string, GroundedMatrixField> = {};
  for (const col of columns) {
    const entry = rawCells[col.id] || rawCells[col.label];
    const value = typeof entry?.value === "string" && entry.value.trim() ? entry.value.trim() : "—";
    const quote = typeof entry?.quote === "string" ? entry.quote.trim() : "";
    const match = verifyQuoteInPaper(quote, paper.sections);
    verifiedCells[col.id] = {
      value,
      quote: quote || undefined,
      sectionId: match.sectionId,
      paragraphId: match.paragraphId,
      verified: quote ? match.verified : undefined,
    };
  }

  return { cells: verifiedCells, usedModel };
}
