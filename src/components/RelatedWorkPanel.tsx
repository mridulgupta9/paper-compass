"use client";

import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Compass,
  GitBranch,
  Link2,
  Pin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import type { PaperRecord, SuggestedComparison } from "@/lib/types";
import { ProofBadge } from "./ProofBadge";

interface RelatedWorkPanelProps {
  paper: PaperRecord;
  allTopicPapers: PaperRecord[];
  deterministicComparisons: SuggestedComparison[];
  hasAiKey: boolean;
  analyzing: boolean;
  analyzeError: string | null;
  onRunAiAnalysis: () => void;
  onOpenSettings: () => void;
  onSelectCitation: (refKey: string) => void;
  onJumpToProof: (sectionId?: string, paragraphId?: string) => void;
  onSelectPaper: (paperId: string, paragraphId?: string) => void;
  onPinComparisonPair: (comp: SuggestedComparison) => void;
}

export function RelatedWorkPanel({
  paper,
  deterministicComparisons,
  hasAiKey,
  analyzing,
  analyzeError,
  onRunAiAnalysis,
  onOpenSettings,
  onSelectCitation,
  onJumpToProof,
  onSelectPaper,
  onPinComparisonPair,
}: RelatedWorkPanelProps) {
  const [openCards, setOpenCards] = useState({
    suggestions: true,
    triage: true,
    citations: false,
  });

  const toggleCard = (key: keyof typeof openCards) =>
    setOpenCards((prev) => ({ ...prev, [key]: !prev[key] }));

  // Deterministic Related-Work citation index (works 100% without AI!)
  const rwSections = paper.sections.filter((s) => s.isRelatedWork);
  const scanSections = rwSections.length > 0 ? rwSections : paper.sections.slice(0, 3);
  const refMentionMap = new Map<
    string,
    { count: number; firstSectionId: string; firstParagraphId: string; sectionLabel: string }
  >();

  for (const sec of scanSections) {
    for (const p of sec.paragraphs) {
      for (const refKey of p.citations) {
        const cur = refMentionMap.get(refKey);
        if (cur) {
          cur.count += 1;
        } else {
          refMentionMap.set(refKey, {
            count: 1,
            firstSectionId: sec.id,
            firstParagraphId: p.id,
            sectionLabel: `§${sec.number}`,
          });
        }
      }
    }
  }

  const deterministicRefs = Array.from(refMentionMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 24)
    .map(([key, info]) => ({ ref: paper.references[key], ...info }))
    .filter((x) => Boolean(x.ref));

  const ai = paper.aiAnalysis;
  const allSuggestions = [...(ai?.suggestedComparisons || []), ...deterministicComparisons];

  const priorityBadge = (priority: "core" | "skim" | "skip") => {
    if (priority === "core") {
      return { bg: "var(--warm-soft)", color: "var(--warm)", label: "Core Read" };
    }
    if (priority === "skim") {
      return { bg: "var(--ai-soft)", color: "var(--ai)", label: "Skim" };
    }
    return { bg: "var(--bg-subtle)", color: "var(--ink-soft)", label: "Skip" };
  };

  return (
    <div className="space-y-4">
      {/* Suggested Comparisons Card (Collapsible) */}
      <div
        className="rounded-2xl border p-4 space-y-3"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <button
          type="button"
          onClick={() => toggleCard("suggestions")}
          className="w-full flex items-center justify-between gap-2 cursor-pointer text-left"
        >
          <div className="flex items-center gap-2">
            {openCards.suggestions ? (
              <ChevronDown className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
            )}
            <Compass className="h-4 w-4" style={{ color: "var(--warm)" }} />
            <h3 className="text-sm font-semibold">Suggested Comparisons ({allSuggestions.length})</h3>
          </div>
          <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
            {openCards.suggestions ? "Hide" : "Show"}
          </span>
        </button>

        {openCards.suggestions && (allSuggestions.length === 0 ? (
          <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            Add a second paper to this topic board (or run Grounded Analysis) to surface cross-citations, shared benchmark tables, and method contrasts automatically.
          </p>
        ) : (
          <div className="space-y-2.5">
            {allSuggestions.map((comp) => (
              <div
                key={comp.id}
                className="rounded-xl border p-3 space-y-2 transition-colors"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                    style={{
                      backgroundColor:
                        comp.source === "deterministic" ? "var(--accent-soft)" : "var(--ai-soft)",
                      color:
                        comp.source === "deterministic" ? "var(--accent-ink)" : "var(--ai)",
                    }}
                  >
                    {comp.source === "deterministic" ? "Verified Link" : "AI Contrast"}
                  </span>
                  {comp.source === "ai" && (
                    <ProofBadge
                      verified={comp.verified}
                      sectionId={comp.sectionId}
                      paragraphId={comp.paragraphId}
                      quote={comp.quote}
                      onJump={onJumpToProof}
                    />
                  )}
                </div>

                <p className="text-xs font-semibold leading-snug">{comp.title}</p>
                <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  {comp.summary}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {comp.paragraphId && (
                    <button
                      type="button"
                      onClick={() =>
                        comp.paperAId === paper.id
                          ? onJumpToProof(comp.sectionId, comp.paragraphId)
                          : onSelectPaper(comp.paperAId, comp.paragraphId)
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                      style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                    >
                      Read in Paper
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}

                  {comp.targetRefKey && paper.references[comp.targetRefKey] && (
                    <button
                      type="button"
                      onClick={() => onSelectCitation(comp.targetRefKey!)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                      style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
                    >
                      <Link2 className="h-3 w-3" />
                      Inspect Citation
                    </button>
                  )}

                  {comp.paperBId && (
                    <button
                      type="button"
                      onClick={() => onPinComparisonPair(comp)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                      style={{ backgroundColor: "var(--warm-soft)", color: "var(--warm)" }}
                    >
                      <Pin className="h-3 w-3" />
                      Pin Both to Compare Board
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Optional Grounded AI Analysis Banner / Trigger (Collapsible) */}
      <div
        className="rounded-2xl border p-4 space-y-3"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleCard("triage")}
            className="flex items-start gap-2 text-left cursor-pointer flex-1 min-w-0"
          >
            {openCards.triage ? (
              <ChevronDown className="h-4 w-4 mt-0.5 shrink-0" style={{ color: "var(--ink-muted)" }} />
            ) : (
              <ChevronRight className="h-4 w-4 mt-0.5 shrink-0" style={{ color: "var(--ink-muted)" }} />
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 shrink-0" style={{ color: "var(--ai)" }} />
                <h3 className="text-sm font-semibold">3-Pass Summary & Lineage</h3>
              </div>
              {openCards.triage && (
                <p className="text-xs mt-1 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Every AI claim is code-checked against the paper text with a clickable{" "}
                  <span className="font-medium" style={{ color: "var(--accent-ink)" }}>
                    Proof
                  </span>{" "}
                  jump.
                </p>
              )}
            </div>
          </button>
          {hasAiKey ? (
            <button
              type="button"
              disabled={analyzing}
              onClick={onRunAiAnalysis}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: "var(--ai)" }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? "animate-spin" : ""}`} />
              {analyzing ? "Verifying…" : ai ? "Re-run" : "Analyze"}
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer"
              style={{ borderColor: "var(--border-strong)", color: "var(--ink)" }}
            >
              Add Free Key
            </button>
          )}
        </div>

        {openCards.triage && analyzeError && (
          <p
            className="text-xs rounded-lg p-2.5"
            style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
          >
            {analyzeError}
          </p>
        )}

        {/* Grounded 3-Pass Triage Cards */}
        {openCards.triage && ai && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-1 gap-2.5">
              {(
                [
                  ["Problem & Gap", ai.triage.problem],
                  ["Core Mechanism", ai.triage.coreIdea],
                  ["Key Results", ai.triage.keyResults],
                  ["Skeptic / Limitations", ai.triage.limitations],
                  ["Compute & Cost", ai.triage.computeCost],
                ] as const
              ).map(([label, claim]) => (
                <div
                  key={label}
                  className="rounded-xl border p-3 space-y-1.5"
                  style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--ink-muted)" }}>
                      {label}
                    </span>
                    <ProofBadge
                      verified={claim.verified}
                      sectionLabel={claim.sectionLabel}
                      sectionId={claim.sectionId}
                      paragraphId={claim.paragraphId}
                      quote={claim.quote}
                      onJump={onJumpToProof}
                    />
                  </div>
                  <p className="text-xs leading-relaxed">{claim.text}</p>
                </div>
              ))}
            </div>

            {/* Lineage Flow */}
            {ai.lineage.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <GitBranch className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                  <span>Idea Lineage (How We Got Here)</span>
                </div>
                <div className="space-y-2">
                  {ai.lineage.map((node, i) => (
                    <div
                      key={`${node.stage}-${i}`}
                      className="rounded-xl border p-3 space-y-1 relative"
                      style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-xs font-semibold">
                          <span style={{ color: "var(--accent)" }}>{i + 1}.</span> {node.label}
                        </span>
                        <ProofBadge
                          verified={node.verified}
                          sectionId={node.sectionId}
                          paragraphId={node.paragraphId}
                          quote={node.quote}
                          onJump={onJumpToProof}
                        />
                      </div>
                      <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                        {node.note}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Grouped Related-Work Taxonomy Matrix */}
            {ai.relatedWorkGroups.length > 0 && (
              <div className="space-y-3 pt-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-muted)" }}>
                  Decompressed Related-Work Buckets
                </h4>
                {ai.relatedWorkGroups.map((group) => (
                  <div
                    key={group.groupName}
                    className="rounded-xl border p-3 space-y-2.5"
                    style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                  >
                    <div>
                      <p className="text-xs font-semibold">{group.groupName}</p>
                      <p className="text-[11px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
                        {group.summary}
                      </p>
                    </div>
                    <div className="space-y-2">
                      {group.entries.map((entry, idx) => {
                        const badge = priorityBadge(entry.priority);
                        return (
                          <div
                            key={`${entry.refLabel}-${idx}`}
                            className="rounded-lg border p-2.5 space-y-1.5"
                            style={{
                              backgroundColor: "var(--bg-elevated)",
                              borderColor: "var(--border)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  entry.refKey && paper.references[entry.refKey]
                                    ? onSelectCitation(entry.refKey)
                                    : onJumpToProof(entry.sectionId, entry.paragraphId)
                                }
                                className="text-xs font-semibold text-left hover:underline cursor-pointer"
                                style={{ color: "var(--accent-ink)" }}
                              >
                                {entry.refLabel}
                              </button>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                                  style={{ backgroundColor: badge.bg, color: badge.color }}
                                >
                                  {badge.label}
                                </span>
                                <ProofBadge
                                  verified={entry.verified}
                                  sectionLabel={entry.sectionLabel}
                                  sectionId={entry.sectionId}
                                  paragraphId={entry.paragraphId}
                                  quote={entry.quote}
                                  onJump={onJumpToProof}
                                />
                              </div>
                            </div>
                            <p className="text-[11px] leading-relaxed">{entry.methodSummary}</p>
                            {entry.limitationCited && (
                              <p
                                className="text-[11px] leading-relaxed"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                <span className="font-medium">Critique here:</span>{" "}
                                {entry.limitationCited}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Deterministic Related-Work Citation Index (Collapsible, works 100% without AI!) */}
      <div
        className="rounded-2xl border p-4 space-y-3"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <button
          type="button"
          onClick={() => toggleCard("citations")}
          className="w-full flex items-center justify-between gap-2 cursor-pointer text-left"
        >
          <div className="flex items-center gap-1.5">
            {openCards.citations ? (
              <ChevronDown className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
            )}
            <ShieldCheck className="h-4 w-4" style={{ color: "var(--accent)" }} />
            <h3 className="text-sm font-semibold">
              {rwSections.length > 0 ? "Related Work Citations" : "Top Cited References"} ({deterministicRefs.length})
            </h3>
          </div>
          <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
            {openCards.citations ? "Hide" : "Show"}
          </span>
        </button>

        {openCards.citations && (deterministicRefs.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            No inline citations parsed for this paper (you can still inspect the original PDF via the toggle).
          </p>
        ) : (
          <div className="space-y-2">
            {deterministicRefs.map(({ ref, count, firstSectionId, firstParagraphId, sectionLabel }) => (
              <div
                key={ref.key}
                className="rounded-xl border p-3 space-y-1.5"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectCitation(ref.key)}
                    className="text-xs font-semibold text-left leading-snug hover:underline cursor-pointer"
                  >
                    <span style={{ color: "var(--accent)" }}>[{ref.number}]</span> {ref.title}
                  </button>
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
                  >
                    {count}× cited
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {ref.year && <span>{ref.year}</span>}
                  {ref.venue && <span>· {ref.venue.slice(0, 36)}</span>}
                  {typeof ref.citationCount === "number" && (
                    <span>· {ref.citationCount.toLocaleString()} cites</span>
                  )}
                  <button
                    type="button"
                    onClick={() => onJumpToProof(firstSectionId, firstParagraphId)}
                    className="ml-auto font-medium underline cursor-pointer"
                    style={{ color: "var(--accent)" }}
                  >
                    Jump to {sectionLabel}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
