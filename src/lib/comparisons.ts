import type { PaperRecord, SuggestedComparison } from "./types";

function normalizeTitleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !["with", "from", "that", "this", "using", "based", "towards"].includes(w))
  );
}

function titleMatches(a: string, b: string): boolean {
  const ta = normalizeTitleTokens(a);
  const tb = normalizeTitleTokens(b);
  if (ta.size < 3 || tb.size < 3) return false;
  let hits = 0;
  for (const w of ta) {
    if (tb.has(w)) hits++;
  }
  return hits / Math.min(ta.size, tb.size) >= 0.6;
}

export function buildDeterministicComparisons(
  allTopicPapers: PaperRecord[],
  activePaper?: PaperRecord
): SuggestedComparison[] {
  const suggestions: SuggestedComparison[] = [];

  // 1. Most-discussed baselines inside the active paper
  if (activePaper) {
    const counts = new Map<string, { count: number; paragraphIds: string[]; firstSectionId: string }>();
    for (const sec of activePaper.sections) {
      for (const p of sec.paragraphs) {
        for (const refKey of p.citations) {
          const entry = counts.get(refKey) || { count: 0, paragraphIds: [], firstSectionId: sec.id };
          entry.count += 1;
          entry.paragraphIds.push(p.id);
          counts.set(refKey, entry);
        }
      }
    }

    const topCited = Array.from(counts.entries())
      .filter(([, info]) => info.count >= 2)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 4);

    for (const [refKey, info] of topCited) {
      const ref = activePaper.references[refKey];
      if (!ref) continue;
      suggestions.push({
        id: `det-focus-${activePaper.id}-${refKey}`,
        kind: "baseline-focus",
        source: "deterministic",
        title: `Most-discussed prior work: [${ref.number}] ${ref.title.slice(0, 68)}${ref.title.length > 68 ? "…" : ""}`,
        summary: `Referenced ${info.count} times across the paper (${ref.year ?? "n/a"}${ref.venue ? ` · ${ref.venue}` : ""}). Click to jump straight to every mention.`,
        paperAId: activePaper.id,
        targetRefKey: refKey,
        sectionId: info.firstSectionId,
        paragraphId: info.paragraphIds[0],
        mentionParagraphIds: info.paragraphIds,
      });
    }
  }

  // 2. Direct cross-citations between papers in the same topic board
  for (const pA of allTopicPapers) {
    for (const pB of allTopicPapers) {
      if (pA.id === pB.id) continue;
      if (activePaper && pA.id !== activePaper.id && pB.id !== activePaper.id) continue;
      for (const [refKey, ref] of Object.entries(pA.references)) {
        const matched =
          (pB.arxivId && ref.arxivId && ref.arxivId === pB.arxivId) ||
          titleMatches(ref.title, pB.title);
        if (matched) {
          const mentionIds: string[] = [];
          let firstSec: string | undefined;
          for (const sec of pA.sections) {
            for (const p of sec.paragraphs) {
              if (p.citations.includes(refKey)) {
                mentionIds.push(p.id);
                if (!firstSec) firstSec = sec.id;
              }
            }
          }
          suggestions.push({
            id: `det-xcite-${pA.id}-${pB.id}`,
            kind: "cross-citation",
            source: "deterministic",
            title: `Direct link: "${pA.title.slice(0, 38)}…" cites "${pB.title.slice(0, 38)}…"`,
            summary: `Found ${mentionIds.length || 1} citation mention(s) as [${ref.number}]. Open both to check exact claims side-by-side.`,
            paperAId: pA.id,
            paperBId: pB.id,
            targetRefKey: refKey,
            sectionId: firstSec,
            paragraphId: mentionIds[0],
            mentionParagraphIds: mentionIds,
          });
          break;
        }
      }
    }
  }

  // 3. Shared benchmark tables across papers in this topic board
  const benchMap = new Map<string, PaperRecord[]>();
  for (const p of allTopicPapers) {
    for (const b of p.benchmarksDetected) {
      const arr = benchMap.get(b) || [];
      arr.push(p);
      benchMap.set(b, arr);
    }
  }
  for (const [bench, papers] of benchMap.entries()) {
    if (papers.length < 2) continue;
    const primary = activePaper && papers.some((p) => p.id === activePaper.id) ? activePaper : papers[0];
    const other = papers.find((p) => p.id !== primary.id) || papers[1];
    suggestions.push({
      id: `det-bench-${bench}-${primary.id}-${other.id}`,
      kind: "shared-benchmark",
      source: "deterministic",
      title: `Shared benchmark (${bench}): ${papers.length} papers in this board`,
      summary: `Compare how "${primary.title.slice(0, 36)}…" and "${other.title.slice(0, 36)}…" evaluate on ${bench}. Pin both tables to your Compare Board.`,
      paperAId: primary.id,
      paperBId: other.id,
    });
  }

  // Deduplicate by id
  const seen = new Set<string>();
  return suggestions.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}
