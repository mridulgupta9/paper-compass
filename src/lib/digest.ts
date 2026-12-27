import type { PaperRecord, PaperSection, SectionDigest } from "./types";

function cleanInlineMarkers(raw: string): string {
  return raw
    .replace(/^###\s+/, "")
    .replace(/\[\[CITE:[^:\]]+:([^\]]+)\]\]/g, "[$1]")
    .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Splits a verbatim paragraph into sentences while preserving EVERY [[CITE:...]] and [[MATH:...]]
 * marker intact so delete-only sentence trimming renders 100% authentic author text & KaTeX!
 */
export function splitVerbatimSentences(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Temporarily mask [[CITE:...]] and [[MATH:...]] blocks so periods inside LaTeX don't split sentences
  const masks: string[] = [];
  const masked = trimmed.replace(/(\[\[CITE:[^\]]+\]\]|\[\[MATH:[\s\S]*?\]\])/g, (m) => {
    const idx = masks.length;
    masks.push(m);
    return `§MSK${idx}§`;
  });

  // Protect common academic abbreviations & decimal numbers
  const protectedText = masked
    .replace(/\b(Fig|Figs|Eq|Eqs|Tab|Tabs|Sec|Secs|Ref|Refs|al|vs|etc|e\.g|i\.e|Dr|Prof|No|cf)\./gi, "$1§DOT§")
    .replace(/(\d)\.(\d)/g, "$1§DOT§$2");

  const parts = protectedText
    .split(/(?<=[.!?])\s+(?=[A-Z0-9§"“'(\[])/)
    .map((s) =>
      s
        .replace(/§DOT§/g, ".")
        .replace(/§MSK(\d+)§/g, (_, idx) => masks[Number(idx)] ?? "")
        .trim()
    )
    .filter(Boolean);

  return parts.length > 0 ? parts : [trimmed];
}

function scoreSentence(sentence: string, index: number, total: number): number {
  const plain = cleanInlineMarkers(sentence);
  let score = 0;
  if (index === 0) score += 3.0;
  if (index === total - 1 && total > 2) score += 1.6;
  if (
    /\b(we propose|we introduce|we present|our method|our approach|in this paper|to address|key idea|unlike|however|outperforms|achieves|improves|limitation|reduces|crucially|specifically|therefore|consequently)\b/i.test(
      plain
    )
  ) {
    score += 4.0;
  }
  if (/\d+(\.\d+)?\s*(%|mIoU|AP|FPR|AUROC|FPS|ms|IoU|Acc)/i.test(plain)) {
    score += 2.6;
  }
  if (/\b(Fig\.|Figure|Table|Eq\.)\s*\d/i.test(plain)) {
    score += 1.2;
  }
  if (plain.length < 40) score -= 1.0;
  if (plain.length > 360) score -= 1.2;
  return score;
}

export interface DeterministicTrimPlan {
  abstractKeepSentences: number[];
  foldedParagraphs: Record<string, string>;
  keepSentences: Record<string, number[]>;
}

export function buildDeterministicTrimPlan(paper: PaperRecord): DeterministicTrimPlan {
  const absSents = splitVerbatimSentences(paper.abstract);
  const absKeep = pickTopSentenceIndices(absSents, Math.min(2, Math.max(1, Math.ceil(absSents.length * 0.45))));

  const foldedParagraphs: Record<string, string> = {};
  const keepSentences: Record<string, number[]> = {};

  for (const sec of paper.sections) {
    const proseIndices: number[] = [];
    sec.paragraphs.forEach((p, idx) => {
      if (!p.text.startsWith("### ") && !p.isEquation && p.text.trim().length > 20) {
        proseIndices.push(idx);
      }
    });

    // Score each prose paragraph in this section to decide which background/filler paragraphs to fold in Core ¶ & Trim
    const paraScores = proseIndices.map((idx, rank) => {
      const p = sec.paragraphs[idx];
      const plain = cleanInlineMarkers(p.text);
      let s = 0;
      if (rank === 0) s += 3.5; // Opening paragraph of section
      if (rank === proseIndices.length - 1 && proseIndices.length > 2) s += 1.5;
      if (/\b(we propose|our method|our approach|key idea|we introduce|main results|outperforms|limitation|conclusion|in summary)\b/i.test(plain)) {
        s += 3.5;
      }
      if (/\d+(\.\d+)?\s*(%|mIoU|AP|FPR|AUROC)/i.test(plain)) {
        s += 2.2;
      }
      if (/\b(implementation details|hyperparameter|training details|optimizer|learning rate|batch size|hardware|gpu|acknowledg|remainder of this paper|organized as follows)\b/i.test(plain)) {
        s -= 3.2;
      }
      return { id: p.id, score: s, plain, rank };
    });

    // Fold ~35-45% lowest-signal paragraphs when a section has >= 3 prose paragraphs
    if (paraScores.length >= 3) {
      const targetFoldCount = Math.max(1, Math.floor(paraScores.length * 0.4));
      const sortedLow = [...paraScores]
        .filter((x) => x.rank > 0) // always keep opening paragraph of each section
        .sort((a, b) => a.score - b.score)
        .slice(0, targetFoldCount);

      for (const item of sortedLow) {
        let reason = "supporting detail";
        if (/implementation|hyperparameter|optimizer|learning rate|batch size|gpu/i.test(item.plain)) {
          reason = "implementation setup";
        } else if (/organized as follows|remainder of/i.test(item.plain)) {
          reason = "paper outline";
        } else if (sec.isRelatedWork) {
          reason = "additional prior work";
        } else if (/ablation|furthermore|moreover|additionally/i.test(item.plain)) {
          reason = "extra elaboration";
        }
        foldedParagraphs[item.id] = reason;
      }
    }

    // For every paragraph, pick the 1-2 load-bearing verbatim sentences for Sentence-Level Trim
    for (const p of sec.paragraphs) {
      if (p.text.startsWith("### ") || p.isEquation) continue;
      const sents = splitVerbatimSentences(p.text);
      if (sents.length <= 2) {
        keepSentences[p.id] = sents.map((_, i) => i);
      } else {
        const keepCount = sents.length >= 6 ? 2 : sents.length >= 4 ? 2 : 1;
        keepSentences[p.id] = pickTopSentenceIndices(sents, keepCount);
      }
    }
  }

  return {
    abstractKeepSentences: absKeep,
    foldedParagraphs,
    keepSentences,
  };
}

export function enforceSafeFoldedParagraphs(
  paper: PaperRecord,
  rawFolded: Record<string, string>
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const sec of paper.sections) {
    const prose = sec.paragraphs.filter(
      (p) => !p.text.startsWith("### ") && !p.isEquation && p.text.trim().length > 20
    );
    if (prose.length <= 1) continue;
    // Never fold more than ~55% of any section (always keep at least 1-2 core paragraphs visible!)
    const maxFold = Math.min(Math.floor(prose.length * 0.55), prose.length - 1);
    const candidates = prose
      .map((p, idx) => ({ id: p.id, idx, reason: rawFolded[p.id] }))
      .filter((x) => Boolean(x.reason));

    // Prefer keeping the opening paragraph of each section visible unless there are fewer than maxFold other candidates
    const ordered = [
      ...candidates.filter((c) => c.idx > 0),
      ...candidates.filter((c) => c.idx === 0),
    ].slice(0, maxFold);

    for (const item of ordered) {
      safe[item.id] = item.reason!;
    }
  }
  return safe;
}

export function enforceTightKeepSentences(
  paper: PaperRecord,
  aiKeep: Record<string, number[]> | undefined,
  detKeep: Record<string, number[]>
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const sec of paper.sections) {
    for (const p of sec.paragraphs) {
      if (p.text.startsWith("### ") || p.isEquation) continue;
      const sents = splitVerbatimSentences(p.text);
      if (sents.length <= 1) continue;

      // Strict sentence cap so Sent Trim is genuinely tight (1-2 key sentences per paragraph!)
      const maxKeep = sents.length >= 6 ? 2 : 1;
      const aiIndices = aiKeep?.[p.id];

      if (aiIndices && aiIndices.length > 0 && aiIndices.length <= maxKeep && aiIndices.length < sents.length) {
        out[p.id] = aiIndices;
      } else if (aiIndices && aiIndices.length > maxKeep) {
        // Gemini kept too many sentences (e.g. [0,1,2,3]) — pick the top maxKeep from Gemini's list by signal score!
        out[p.id] = aiIndices
          .map((idx) => ({ idx, score: scoreSentence(sents[idx] || "", idx, sents.length) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, maxKeep)
          .map((x) => x.idx)
          .sort((a, b) => a - b);
      } else {
        // Fallback to deterministic top 1-2 sentences if Gemini omitted this paragraph (e.g. later sections)
        const fallback = detKeep[p.id];
        if (fallback && fallback.length > 0 && fallback.length < sents.length) {
          out[p.id] = fallback.slice(0, maxKeep);
        } else {
          out[p.id] = pickTopSentenceIndices(sents, maxKeep);
        }
      }
    }
  }
  return out;
}

function pickTopSentenceIndices(sents: string[], count: number): number[] {
  if (sents.length <= count) return sents.map((_, i) => i);
  return sents
    .map((s, i) => ({ i, score: scoreSentence(s, i, sents.length) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.i)
    .sort((a, b) => a - b);
}

export function buildDeterministicAbstractDigest(paper: PaperRecord): {
  skim: string;
  summaryBullets: string[];
} {
  const sentences = splitVerbatimSentences(paper.abstract).map(cleanInlineMarkers);
  if (sentences.length === 0) {
    return {
      skim: paper.abstract.slice(0, 220),
      summaryBullets: [paper.abstract],
    };
  }

  const first = sentences[0];
  const propose = sentences.find(
    (s, i) => i > 0 && /\b(we propose|we introduce|we present|our|method|framework)\b/i.test(s)
  );
  const result = sentences.find(
    (s, i) =>
      i > 0 &&
      s !== propose &&
      /\b(experiment|outperform|achiev|state-of-the-art|benchmark|%|mIoU|AP|FPR)\b/i.test(s)
  );

  const skimParts = [first];
  if (propose && propose !== first) skimParts.push(propose);
  else if (sentences[sentences.length - 1] && sentences[sentences.length - 1] !== first) {
    skimParts.push(sentences[sentences.length - 1]);
  }

  const bullets: string[] = [];
  if (first) bullets.push(`**Context:** ${first}`);
  if (propose) bullets.push(`**Approach:** ${propose}`);
  if (result) bullets.push(`**Results:** ${result}`);
  if (bullets.length < 2) {
    for (const s of sentences.slice(1, 4)) {
      if (!bullets.some((b) => b.includes(s))) bullets.push(s);
    }
  }

  return {
    skim: skimParts.join(" ").slice(0, 360),
    summaryBullets: bullets.slice(0, 4),
  };
}

export function buildDeterministicSectionDigest(sec: PaperSection): SectionDigest {
  const proseParas = sec.paragraphs.filter(
    (p) => !p.isEquation && !p.text.startsWith("### ") && p.text.trim().length > 25
  );
  const subheadings = sec.paragraphs
    .filter((p) => p.text.startsWith("### "))
    .map((p) => p.text.replace(/^###\s+/, "").trim());

  if (proseParas.length === 0) {
    return {
      sectionId: sec.id,
      skim: `Section §${sec.number} (${sec.title}) contains ${sec.paragraphs.length} item(s).`,
      summaryBullets: subheadings.length > 0 ? subheadings.map((h) => `Covers **${h}**`) : [],
      keyTakeaway: sec.title,
    };
  }

  const allScored: Array<{ text: string; score: number; order: number }> = [];
  let order = 0;
  for (const para of proseParas) {
    const sents = splitVerbatimSentences(para.text).map(cleanInlineMarkers);
    sents.forEach((s, idx) => {
      allScored.push({ text: s, score: scoreSentence(s, idx, sents.length), order: order++ });
    });
  }

  const topForSkim = [...allScored]
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .sort((a, b) => a.order - b.order)
    .map((x) => x.text);

  const skim =
    topForSkim.join(" ").slice(0, 340) ||
    cleanInlineMarkers(proseParas[0].text).slice(0, 260);

  const bullets: string[] = [];
  const step = Math.max(1, Math.floor(proseParas.length / 4));
  for (let i = 0; i < proseParas.length && bullets.length < 4; i += step) {
    const sents = splitVerbatimSentences(proseParas[i].text).map(cleanInlineMarkers);
    if (sents.length > 0) {
      const best = [...sents].sort(
        (a, b) =>
          scoreSentence(b, sents.indexOf(b), sents.length) -
          scoreSentence(a, sents.indexOf(a), sents.length)
      )[0];
      if (best && !bullets.includes(best)) {
        bullets.push(best.slice(0, 260));
      }
    }
  }
  if (subheadings.length > 0 && bullets.length < 4) {
    bullets.unshift(`**Subtopics:** ${subheadings.slice(0, 5).join(" · ")}`);
  }

  const keyTakeaway = topForSkim[0]?.slice(0, 180) || `${sec.title} (${proseParas.length} paragraphs)`;

  return {
    sectionId: sec.id,
    skim,
    summaryBullets: bullets,
    keyTakeaway,
  };
}
