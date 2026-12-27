"use client";

import katex from "katex";
import React from "react";
import type { AcronymEntry, CitationRef, PaperFigure, SymbolEntry } from "@/lib/types";

interface RichMathTextProps {
  text: string;
  displayEquation?: boolean;
  markdown?: boolean;
  highlightQuery?: string;
  exactWord?: boolean;
  references?: Record<string, CitationRef>;
  onSelectCitation?: (refKey: string) => void;
  figures?: PaperFigure[];
  onPeekFigure?: (fig: PaperFigure) => void;
  acronyms?: AcronymEntry[];
  onPeekAcronym?: (acr: AcronymEntry) => void;
  symbols?: SymbolEntry[];
  onPeekSymbols?: (matches: SymbolEntry[], rawExpr: string) => void;
  className?: string;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightPlainText(
  str: string,
  query?: string,
  exactWord = false,
  keyPrefix = "h"
): React.ReactNode {
  const q = query?.trim();
  if (!q || q.length < 2) return str;
  try {
    const pattern = exactWord ? `(\\b${escapeRegExp(q)}\\b)` : `(${escapeRegExp(q)})`;
    const rx = new RegExp(pattern, "gi");
    const pieces = str.split(rx);
    if (pieces.length <= 1) return str;
    return pieces.map((piece, i) =>
      i % 2 === 1 ? (
        <mark
          key={`${keyPrefix}-${i}`}
          className="rounded px-0.5"
          style={{ backgroundColor: "var(--bg-highlight)", color: "var(--ink)" }}
        >
          {piece}
        </mark>
      ) : (
        <React.Fragment key={`${keyPrefix}-${i}`}>{piece}</React.Fragment>
      )
    );
  } catch {
    return str;
  }
}

function sanitizeLatexForKatex(expr: string): string {
  let s = expr.trim();
  // 1. Remove empty optional alignment on array from LaTeXML: \begin{array}[]{ccc} -> \begin{array}{ccc}
  s = s.replace(/\\begin\{array\}\[\]/g, "\\begin{array}");
  // 2. Strip LaTeXML's broken double-brace \mathopen{}\mathclose{{\left ... }}\right wrappers
  s = s.replace(/\\mathopen\{\}\\mathclose\{\{\\left/g, "\\left");
  s = s.replace(/\\mathopen\{\}\\mathclose\{\\left/g, "\\left");
  s = s.replace(/\}\}\\right/g, "\\right");
  s = s.replace(/\\mathopen\{\}\\mathclose\{\}/g, "");
  // 3. Map common LaTeX package macros that KaTeX doesn't ship natively
  s = s.replace(/\\nicefrac\b/g, "\\tfrac");
  s = s.replace(/\\up(alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|omega)\b/g, "\\$1");
  return s;
}

function renderLatexHtml(expr: string, displayMode: boolean): string {
  const cleaned = sanitizeLatexForKatex(expr);
  if (!cleaned) return "";
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return cleaned;
  }
}

function findMatchingFigure(
  refText: string,
  figures?: PaperFigure[]
): PaperFigure | undefined {
  if (!figures || figures.length === 0) return undefined;
  const m = refText.match(/^(Fig(?:ure)?|Tab(?:le)?)\.?\s*(\d+[a-z]?)/i);
  if (!m) return undefined;
  const isTable = /^tab/i.test(m[1]);
  const num = m[2].toLowerCase();
  return figures.find((f) => {
    if (isTable && f.kind !== "table") return false;
    if (!isTable && f.kind !== "figure") return false;
    const fm = f.label.match(/(\d+[a-z]?)/i);
    return fm && fm[1].toLowerCase() === num;
  });
}

function renderInteractivePlainText(
  str: string,
  keyPrefix: string,
  highlightQuery?: string,
  exactWord = false,
  figures?: PaperFigure[],
  onPeekFigure?: (fig: PaperFigure) => void,
  acronyms?: AcronymEntry[],
  onPeekAcronym?: (acr: AcronymEntry) => void
): React.ReactNode {
  const canPeekFig = Boolean(onPeekFigure && figures && figures.length > 0);
  const acronymMap = new Map<string, AcronymEntry>();
  if (onPeekAcronym && acronyms && acronyms.length > 0) {
    for (const a of acronyms) {
      if (a.term.length >= 2 && a.term.length <= 16) {
        acronymMap.set(a.term, a);
      }
    }
  }
  const canPeekAcr = acronymMap.size > 0;

  if (!canPeekFig && !canPeekAcr) {
    return highlightPlainText(str, highlightQuery, exactWord, keyPrefix);
  }

  const patterns: string[] = [];
  if (canPeekFig) {
    patterns.push("\\b(?:Figures?|Figs?\\.|Tables?|Tabs?\\.)\\s*\\d+[a-z]?\\b");
  }
  if (canPeekAcr) {
    const terms = Array.from(acronymMap.keys())
      .sort((a, b) => b.length - a.length)
      .slice(0, 40)
      .map(escapeRegExp);
    if (terms.length > 0) {
      patterns.push(`\\b(?:${terms.join("|")})\\b`);
    }
  }

  if (patterns.length === 0) {
    return highlightPlainText(str, highlightQuery, exactWord, keyPrefix);
  }

  const rx = new RegExp(`(${patterns.join("|")})`, "g");
  const pieces = str.split(rx);
  if (pieces.length <= 1) {
    return highlightPlainText(str, highlightQuery, exactWord, keyPrefix);
  }

  return pieces.map((piece, idx) => {
    if (!piece) return null;
    if (idx % 2 === 1) {
      if (canPeekFig && onPeekFigure) {
        const fig = findMatchingFigure(piece, figures);
        if (fig) {
          return (
            <button
              key={`${keyPrefix}-fig-${idx}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPeekFigure(fig);
              }}
              title={`Peek ${fig.label} right here without losing your spot`}
              className="inline font-sans font-medium underline decoration-dotted underline-offset-2 rounded px-0.5 cursor-pointer hover:opacity-80"
              style={{ color: "var(--warm)" }}
            >
              {piece}
            </button>
          );
        }
      }
      if (canPeekAcr && onPeekAcronym) {
        const acr = acronymMap.get(piece);
        if (acr) {
          return (
            <button
              key={`${keyPrefix}-acr-${idx}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPeekAcronym(acr);
              }}
              title={`${acr.term}: ${acr.expansion}`}
              className="inline underline decoration-dotted underline-offset-2 cursor-pointer hover:opacity-80"
              style={{ textDecorationColor: "var(--accent)" }}
            >
              {highlightPlainText(piece, highlightQuery, exactWord, `${keyPrefix}-ah-${idx}`)}
            </button>
          );
        }
      }
    }
    return (
      <React.Fragment key={`${keyPrefix}-p-${idx}`}>
        {highlightPlainText(piece, highlightQuery, exactWord, `${keyPrefix}-hl-${idx}`)}
      </React.Fragment>
    );
  });
}

function normalizeLatexKey(raw: string): string {
  return raw
    .replace(/^\$+|\$+$/g, "")
    .replace(/\\(?:mathbf|boldsymbol|bm|mathrm|mathit|text|operatorname|hat|tilde|bar|vec|overline)\{([^{}]+)\}/g, "$1")
    .replace(/\\left|\\right|\\,|\\;|\\:|\\!/g, "")
    .replace(/\{([a-zA-Z0-9])\}/g, "$1")
    .replace(/\s+/g, "")
    .trim();
}

function matchSymbolsInMath(expr: string, symbols?: SymbolEntry[]): SymbolEntry[] {
  if (!symbols || symbols.length === 0) return [];
  const normExpr = normalizeLatexKey(expr);
  if (!normExpr) return [];

  const exactMatches: SymbolEntry[] = [];
  const subMatches: SymbolEntry[] = [];

  for (const sym of symbols) {
    const rawSym = sym.symbol.trim();
    const isMathSym =
      rawSym.includes("$") || rawSym.includes("\\") || rawSym.includes("_") || rawSym.includes("^") || rawSym.length <= 3;
    if (!isMathSym) continue;
    const normSym = normalizeLatexKey(rawSym);
    if (!normSym) continue;

    if (normExpr === normSym) {
      exactMatches.push(sym);
    } else if (normSym.length >= 2 && normExpr.includes(normSym)) {
      subMatches.push(sym);
    } else if (normSym.length === 1 && /^[a-zA-Z]$/.test(normSym)) {
      const rx = new RegExp(`(^|[^a-zA-Z\\\\])${normSym}([^a-zA-Z]|$)`);
      if (rx.test(normExpr)) {
        subMatches.push(sym);
      }
    }
  }

  const combined = exactMatches.length > 0 ? exactMatches : subMatches;
  const seen = new Set<string>();
  return combined.filter((s) => {
    if (seen.has(s.symbol)) return false;
    seen.add(s.symbol);
    return true;
  }).slice(0, 6);
}

function renderInlineFragment(
  input: string,
  references?: Record<string, CitationRef>,
  onSelectCitation?: (refKey: string) => void,
  enableMarkdown = false,
  highlightQuery?: string,
  exactWord = false,
  figures?: PaperFigure[],
  onPeekFigure?: (fig: PaperFigure) => void,
  acronyms?: AcronymEntry[],
  onPeekAcronym?: (acr: AcronymEntry) => void,
  symbols?: SymbolEntry[],
  onPeekSymbols?: (matches: SymbolEntry[], rawExpr: string) => void
): React.ReactNode[] {
  // Tokenize [[CITE:...]], [[MATH:...]], $$...$$, $...$, \(...\), **bold**, `code`
  const tokenRegex =
    /(\[\[CITE:[^:\]]+:[^\]]+\]\]|\[\[MATH:[\s\S]*?\]\]|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)(?:[^$\\]|\\.)+?(?<!\s)\$|\*\*[^*]+?\*\*|`[^`]+`)/g;

  const parts = input.split(tokenRegex);
  return parts.map((part, idx) => {
    if (!part) return null;

    // 1. Inline Citation Pill
    const citeMatch = part.match(/^\[\[CITE:([^:]+):([^\]]+)\]\]$/);
    if (citeMatch) {
      const [, refKey, label] = citeMatch;
      const ref = references?.[refKey];
      if (onSelectCitation) {
        return (
          <button
            key={`c-${refKey}-${idx}`}
            type="button"
            onClick={() => onSelectCitation(refKey)}
            title={ref ? `${ref.title} (${ref.year ?? ""})` : `Citation ${label}`}
            className="mx-0.5 inline-flex items-center rounded px-1.5 py-0.5 text-[0.78em] font-sans font-medium align-baseline transition-colors hover:opacity-85 cursor-pointer"
            style={{
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent-ink)",
            }}
          >
            [{label}]
          </button>
        );
      }
      return <span key={`c-${idx}`}>[{label}]</span>;
    }

    // 2. Explicit [[MATH:...]] extracted from arXiv HTML
    const explicitMath = part.match(/^\[\[MATH:([\s\S]*)\]\]$/);
    if (explicitMath) {
      const expr = explicitMath[1];
      const html = renderLatexHtml(expr, false);
      const matchedSyms = onPeekSymbols ? matchSymbolsInMath(expr, symbols) : [];
      if (matchedSyms.length > 0 && onPeekSymbols) {
        return (
          <button
            key={`m-${idx}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPeekSymbols(matchedSyms, expr);
            }}
            title={matchedSyms.map((s) => `${s.symbol.replace(/\$/g, "")}: ${s.meaning}`).join(" · ")}
            className="inline-block align-baseline mx-0.5 rounded px-0.5 cursor-pointer border-b border-dotted transition-colors hover:opacity-80"
            style={{ borderColor: "var(--ai)" }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return (
        <span
          key={`m-${idx}`}
          className="inline-block align-baseline mx-0.5"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }

    // 3. Display math $$...$$ or \[...\]
    if ((part.startsWith("$$") && part.endsWith("$$")) || (part.startsWith("\\[") && part.endsWith("\\]"))) {
      const expr = part.slice(2, -2);
      const html = renderLatexHtml(expr, true);
      return (
        <span
          key={`dm-${idx}`}
          className="block my-2 overflow-x-auto"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }

    // 4. Inline math $...$ or \(...\)
    if (
      (part.startsWith("$") && part.endsWith("$") && part.length > 2) ||
      (part.startsWith("\\(") && part.endsWith("\\)"))
    ) {
      const expr = part.startsWith("$") ? part.slice(1, -1) : part.slice(2, -2);
      const html = renderLatexHtml(expr, false);
      const matchedSyms = onPeekSymbols ? matchSymbolsInMath(expr, symbols) : [];
      if (matchedSyms.length > 0 && onPeekSymbols) {
        return (
          <button
            key={`im-${idx}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPeekSymbols(matchedSyms, expr);
            }}
            title={matchedSyms.map((s) => `${s.symbol.replace(/\$/g, "")}: ${s.meaning}`).join(" · ")}
            className="inline-block align-baseline rounded px-0.5 cursor-pointer border-b border-dotted transition-colors hover:opacity-80"
            style={{ borderColor: "var(--ai)" }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return (
        <span
          key={`im-${idx}`}
          className="inline-block align-baseline"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }

    // 5. Markdown bold & inline code (for Explain modal / notes)
    if (enableMarkdown && part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={`b-${idx}`} className="font-semibold">
          {renderInlineFragment(part.slice(2, -2), references, onSelectCitation, false)}
        </strong>
      );
    }
    if (enableMarkdown && part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={`cd-${idx}`}
          className="font-mono-code rounded px-1 py-0.5 text-[0.88em]"
          style={{ backgroundColor: "var(--bg-subtle)" }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    return (
      <React.Fragment key={`t-${idx}`}>
        {renderInteractivePlainText(
          part,
          `hl-${idx}`,
          highlightQuery,
          exactWord,
          figures,
          onPeekFigure,
          acronyms,
          onPeekAcronym
        )}
      </React.Fragment>
    );
  });
}

export function RichMathText({
  text,
  displayEquation = false,
  markdown = false,
  highlightQuery,
  exactWord = false,
  references,
  onSelectCitation,
  figures,
  onPeekFigure,
  acronyms,
  onPeekAcronym,
  symbols,
  onPeekSymbols,
  className = "",
}: RichMathTextProps) {
  // Display equation mode: render directly as centered KaTeX display math if no explicit wrapper
  if (displayEquation) {
    const cleaned = text.replace(/^\[\[MATH:([\s\S]*)\]\]$/, "$1").trim();
    const looksLikeMath = !cleaned.includes("[[MATH:") && cleaned.length < 600;
    if (looksLikeMath) {
      const html = renderLatexHtml(cleaned, true);
      const matchedSyms = onPeekSymbols ? matchSymbolsInMath(cleaned, symbols) : [];
      return (
        <div className="space-y-1">
          <div
            className={`overflow-x-auto py-1.5 ${className}`}
            dangerouslySetInnerHTML={{ __html: html }}
          />
          {matchedSyms.length > 0 && onPeekSymbols && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPeekSymbols(matchedSyms, cleaned);
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium cursor-pointer hover:opacity-85"
              style={{ backgroundColor: "var(--ai-soft)", color: "var(--ai)" }}
            >
              Variables in this eq ({matchedSyms.length})
            </button>
          )}
        </div>
      );
    }
  }

  // Markdown mode (for Explain bullets + paragraphs + math)
  if (markdown) {
    const lines = text.split(/\r?\n/);
    const blocks: React.ReactNode[] = [];
    let bulletItems: string[] = [];

    const flushBullets = (keyPrefix: string) => {
      if (bulletItems.length === 0) return;
      blocks.push(
        <ul key={`ul-${keyPrefix}`} className="list-disc pl-5 space-y-1.5">
          {bulletItems.map((item, i) => (
            <li key={`li-${keyPrefix}-${i}`} className="leading-relaxed">
              {renderInlineFragment(
                item,
                references,
                onSelectCitation,
                true,
                highlightQuery,
                exactWord,
                figures,
                onPeekFigure,
                acronyms,
                onPeekAcronym,
                symbols,
                onPeekSymbols
              )}
            </li>
          ))}
        </ul>
      );
      bulletItems = [];
    };

    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) {
        flushBullets(String(idx));
        return;
      }
      const bulletMatch = line.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
      if (bulletMatch) {
        bulletItems.push(bulletMatch[1]);
      } else {
        flushBullets(String(idx));
        blocks.push(
          <p key={`p-${idx}`} className="leading-relaxed">
            {renderInlineFragment(
              line,
              references,
              onSelectCitation,
              true,
              highlightQuery,
              exactWord,
              figures,
              onPeekFigure,
              acronyms,
              onPeekAcronym,
              symbols,
              onPeekSymbols
            )}
          </p>
        );
      }
    });
    flushBullets("end");

    return <div className={`space-y-2 ${className}`}>{blocks}</div>;
  }

  return (
    <span className={className}>
      {renderInlineFragment(
        text,
        references,
        onSelectCitation,
        false,
        highlightQuery,
        exactWord,
        figures,
        onPeekFigure,
        acronyms,
        onPeekAcronym,
        symbols,
        onPeekSymbols
      )}
    </span>
  );
}
