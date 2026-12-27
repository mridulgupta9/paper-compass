"use client";

import {
  Clock,
  CornerUpRight,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Pin,
  Search,
  Sparkles,
  Star,
  StickyNote,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { prepareImageForGemini } from "@/lib/rasterize";
import type { AIHistoryEntry, AIHistorySourceRef, CompareBasketItem } from "@/lib/types";
import { RichMathText } from "./RichMathText";

interface AICompareDrawerProps {
  topicId: string;
  basket: CompareBasketItem[];
  history: AIHistoryEntry[];
  hasAiKey: boolean;
  onRemoveFromBasket: (key: string) => void;
  onClearBasket: () => void;
  onHistoryAdded: (entry: AIHistoryEntry) => void;
  onToggleStarHistory: (id: string, starred: boolean) => void;
  onDeleteHistory: (id: string) => void;
  onPinInsight: (title: string, content: string) => void;
  onJumpToSourceRef: (ref: AIHistorySourceRef) => void;
  onOpenSettings: () => void;
}

const COMPARE_LENSES = [
  {
    id: "failure-assumptions",
    label: "Failure Modes & Assumptions",
    prompt:
      "Identify hidden assumptions, unstated knobs, edge-case failure modes, and where each method breaks down across these items.",
  },
  {
    id: "differences",
    label: "Key Differences & Tradeoffs",
    prompt:
      "Compare the core technical differences, design tradeoffs, compute/data requirements, and empirical strengths across these items.",
  },
  {
    id: "gaps",
    label: "Find Gaps / Contradictions",
    prompt:
      "Spot any contradictions, unfair comparison setups, missing baselines, or open research gaps left unsolved by these items.",
  },
  {
    id: "combine",
    label: "How to Combine These Ideas",
    prompt:
      "Explain whether and how the strengths of these items could be cleanly unified into a stronger method, and what technical conflict must be resolved.",
  },
];

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function AICompareDrawer({
  topicId,
  basket,
  history,
  hasAiKey,
  onRemoveFromBasket,
  onClearBasket,
  onHistoryAdded,
  onToggleStarHistory,
  onDeleteHistory,
  onPinInsight,
  onJumpToSourceRef,
  onOpenSettings,
}: AICompareDrawerProps) {
  const [open, setOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"basket" | "history">("basket");
  const [selectedLensId, setSelectedLensId] = useState(COMPARE_LENSES[0].id);
  const [customQuestion, setCustomQuestion] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latestEntry, setLatestEntry] = useState<AIHistoryEntry | null>(null);
  const [pinnedEntryId, setPinnedEntryId] = useState<string | null>(null);

  // History filter state
  const [historyFilter, setHistoryFilter] = useState<"all" | "starred" | "compare" | "explain">("all");
  const [historySearch, setHistorySearch] = useState("");

  const activeLens = COMPARE_LENSES.find((l) => l.id === selectedLensId) || COMPARE_LENSES[0];

  const handleRunCompare = async () => {
    if (basket.length === 0) return;
    if (!hasAiKey) {
      onOpenSettings();
      return;
    }

    setRunning(true);
    setError(null);

    try {
      // Rasterize up to 4 figure/snapshot images on-client (converts SVGs cleanly to PNG!)
      let imgBudget = 4;
      const preparedItems = await Promise.all(
        basket.slice(0, 8).map(async (item) => {
          let image: { mimeType: string; data: string } | null = null;
          if (item.imageUrl && imgBudget > 0) {
            imgBudget--;
            image = await prepareImageForGemini(item.imageUrl);
          }
          return {
            paperId: item.paperId,
            paperTitle: item.paperTitle,
            kind: item.kind,
            title: item.title,
            content: item.content,
            tableHtml: item.tableHtml,
            sectionId: item.sectionId,
            paragraphId: item.paragraphId,
            sectionLabel: item.sectionLabel,
            image,
          };
        })
      );

      const question = customQuestion.trim() || activeLens.prompt;
      const lensLabel = customQuestion.trim() ? "Custom Compare" : activeLens.label;

      const res = await fetch("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topicId,
          question,
          lensLabel,
          items: preparedItems,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI Compare failed");
      const entry = data.entry as AIHistoryEntry;
      setLatestEntry(entry);
      onHistoryAdded(entry);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not run AI Compare");
    } finally {
      setRunning(false);
    }
  };

  const handlePinEntry = (entry: AIHistoryEntry) => {
    const title = `${entry.lensLabel || (entry.kind === "compare" ? "AI Compare" : "AI Explain")} (${entry.items.length} item${entry.items.length > 1 ? "s" : ""})`;
    const header = entry.items
      .map((it) => `• ${it.paperTitle.slice(0, 40)} — ${it.title}`)
      .join("\n");
    onPinInsight(title, `${header}\n\n${entry.answer}`);
    setPinnedEntryId(entry.id);
    setTimeout(() => setPinnedEntryId((prev) => (prev === entry.id ? null : prev)), 1800);
  };

  const filteredHistory = history.filter((h) => {
    if (historyFilter === "starred" && !h.starred) return false;
    if (historyFilter === "compare" && h.kind !== "compare") return false;
    if (historyFilter === "explain" && h.kind !== "explain") return false;
    if (historySearch.trim()) {
      const q = historySearch.toLowerCase();
      const hay = `${h.question} ${h.lensLabel || ""} ${h.answer} ${h.items.map((i) => `${i.paperTitle} ${i.title}`).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const renderKindIcon = (kind: string) => {
    if (kind === "figure") return <ImageIcon className="h-3 w-3 shrink-0" style={{ color: "var(--accent)" }} />;
    if (kind === "table") return <Table2 className="h-3 w-3 shrink-0" style={{ color: "var(--warm)" }} />;
    if (kind === "note") return <StickyNote className="h-3 w-3 shrink-0" style={{ color: "var(--ai)" }} />;
    return <FileText className="h-3 w-3 shrink-0" style={{ color: "var(--ink-muted)" }} />;
  };

  const showFloatingTrigger = basket.length > 0 || history.length > 0;

  return (
    <>
      {/* Quiet Floating Bottom-Right Trigger */}
      {showFloatingTrigger && !open && (
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-40 flex items-center gap-2">
          {basket.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setDrawerTab("basket");
                setOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold text-white shadow-lg cursor-pointer transition-transform hover:scale-[1.02]"
              style={{ backgroundColor: "var(--ai)" }}
            >
              <Sparkles className="h-4 w-4" />
              <span>AI Compare ({basket.length})</span>
              {history.length > 0 && (
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">
                  {history.length} saved
                </span>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDrawerTab("history");
                setOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium shadow-md cursor-pointer hover:opacity-90"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-strong)",
                color: "var(--ink)",
              }}
            >
              <History className="h-3.5 w-3.5" style={{ color: "var(--ai)" }} />
              <span>AI History ({history.length})</span>
            </button>
          )}
        </div>
      )}

      {/* AI Compare & Saved History Slide-Over Drawer */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          style={{ backgroundColor: "rgba(20, 18, 15, 0.42)" }}
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full sm:max-w-xl h-full border-l flex flex-col shadow-2xl"
            style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header + 2 Tabs */}
            <div className="p-4 border-b space-y-3 shrink-0" style={{ borderColor: "var(--border)" }}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4" style={{ color: "var(--ai)" }} />
                  <h2 className="text-sm sm:text-base font-semibold">AI Compare & Saved Insights</h2>
                </div>
                <button
                  type="button"
                  aria-label="Close AI Compare drawer"
                  onClick={() => setOpen(false)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                className="grid grid-cols-2 rounded-xl border p-0.5"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                <button
                  type="button"
                  onClick={() => setDrawerTab("basket")}
                  className="rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors"
                  style={{
                    backgroundColor: drawerTab === "basket" ? "var(--bg-elevated)" : "transparent",
                    color: drawerTab === "basket" ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  Compare Basket ({basket.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab("history")}
                  className="rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors"
                  style={{
                    backgroundColor: drawerTab === "history" ? "var(--bg-elevated)" : "transparent",
                    color: drawerTab === "history" ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  Saved History ({history.length})
                </button>
              </div>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {drawerTab === "basket" ? (
                <>
                  {/* Selected Items Chips */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        Selected Items ({basket.length})
                      </span>
                      {basket.length > 0 && (
                        <button
                          type="button"
                          onClick={onClearBasket}
                          className="text-[11px] underline cursor-pointer"
                          style={{ color: "var(--warm)" }}
                        >
                          Clear all
                        </button>
                      )}
                    </div>

                    {basket.length === 0 ? (
                      <div
                        className="rounded-xl border border-dashed p-5 text-center space-y-1.5"
                        style={{ borderColor: "var(--border-strong)", backgroundColor: "var(--bg)" }}
                      >
                        <p className="text-xs font-medium">Your Compare Basket is empty</p>
                        <p className="text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                          Tap <strong>+ Compare</strong> on any Figure, Table, Equation, or Paragraph while reading — or tap <strong>✨</strong> on any card in your Compare Pinboard — then run 1 multimodal comparison here.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {basket.map((item, idx) => (
                          <div
                            key={item.key}
                            className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2"
                            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="text-[10px] font-mono-code font-semibold px-1.5 py-0.5 rounded shrink-0"
                                style={{ backgroundColor: "var(--ai-soft)", color: "var(--ai)" }}
                              >
                                #{idx + 1}
                              </span>
                              {renderKindIcon(item.kind)}
                              <div className="min-w-0">
                                <p className="text-xs font-medium truncate">{item.title}</p>
                                <p className="text-[10px] truncate" style={{ color: "var(--ink-muted)" }}>
                                  {item.paperTitle}
                                  {item.imageUrl ? " · Vision image attached" : ""}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onRemoveFromBasket(item.key)}
                              className="p-1 rounded hover:opacity-75 cursor-pointer shrink-0"
                              style={{ color: "var(--ink-muted)" }}
                              aria-label="Remove item"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 4 Quick Lenses + Custom Question */}
                  {basket.length > 0 && (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <span
                          className="text-[11px] font-semibold uppercase tracking-wide"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          Comparison Lens
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {COMPARE_LENSES.map((lens) => {
                            const active = selectedLensId === lens.id && !customQuestion.trim();
                            return (
                              <button
                                key={lens.id}
                                type="button"
                                onClick={() => {
                                  setSelectedLensId(lens.id);
                                  setCustomQuestion("");
                                }}
                                className="rounded-xl border px-3 py-2 text-left text-xs font-medium cursor-pointer transition-colors"
                                style={{
                                  backgroundColor: active ? "var(--ai-soft)" : "var(--bg)",
                                  borderColor: active ? "var(--ai)" : "var(--border)",
                                  color: active ? "var(--ai)" : "var(--ink)",
                                }}
                              >
                                {lens.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label
                          className="text-[11px] font-medium"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          Or ask your own specific question (optional):
                        </label>
                        <textarea
                          rows={2}
                          value={customQuestion}
                          onChange={(e) => setCustomQuestion(e.target.value)}
                          placeholder="e.g., How would these two handle night rain glare on Waymo cameras?"
                          className="w-full rounded-xl border px-3 py-2 text-xs outline-none resize-none"
                          style={{
                            backgroundColor: "var(--bg)",
                            borderColor: "var(--border)",
                            color: "var(--ink)",
                          }}
                        />
                      </div>

                      <button
                        type="button"
                        disabled={running}
                        onClick={handleRunCompare}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold text-white cursor-pointer hover:opacity-90 disabled:opacity-50"
                        style={{ backgroundColor: "var(--ai)" }}
                      >
                        {running ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {running
                          ? "Comparing with Gemini Vision…"
                          : hasAiKey
                          ? `Compare ${basket.length} Item${basket.length > 1 ? "s" : ""} (Auto-Saved)`
                          : "Save Free Gemini Key to Compare"}
                      </button>

                      {error && (
                        <p
                          className="text-xs rounded-xl p-2.5"
                          style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
                        >
                          {error}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Latest Comparison Output */}
                  {latestEntry && (
                    <div
                      className="rounded-2xl border p-4 space-y-3"
                      style={{ backgroundColor: "var(--bg)", borderColor: "var(--accent)" }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span style={{ color: "var(--accent-ink)" }}>
                            {latestEntry.lensLabel || "Comparison Result"}
                          </span>
                          <span
                            className="text-[10px] font-normal px-1.5 py-0.5 rounded"
                            style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-soft)" }}
                          >
                            {latestEntry.modelUsed} · Auto-saved
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onToggleStarHistory(latestEntry.id, !latestEntry.starred)
                            }
                            className="p-1 rounded-lg cursor-pointer"
                            title="Star insight"
                            style={{
                              color: latestEntry.starred ? "var(--warn)" : "var(--ink-soft)",
                            }}
                          >
                            <Star
                              className="h-3.5 w-3.5"
                              fill={latestEntry.starred ? "currentColor" : "none"}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePinEntry(latestEntry)}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                            style={{
                              backgroundColor:
                                pinnedEntryId === latestEntry.id
                                  ? "var(--accent)"
                                  : "var(--warm-soft)",
                              color:
                                pinnedEntryId === latestEntry.id ? "#ffffff" : "var(--warm)",
                            }}
                          >
                            <Pin className="h-3 w-3" />
                            {pinnedEntryId === latestEntry.id ? "Pinned!" : "Pin to Board"}
                          </button>
                        </div>
                      </div>

                      <div className="text-xs sm:text-[13px] leading-relaxed">
                        <RichMathText text={latestEntry.answer} markdown />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                /* Saved AI History Tab */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[160px]">
                      <Search
                        className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                        style={{ color: "var(--ink-soft)" }}
                      />
                      <input
                        type="text"
                        value={historySearch}
                        onChange={(e) => setHistorySearch(e.target.value)}
                        placeholder="Search past insights…"
                        className="w-full rounded-xl border pl-8 pr-3 py-1.5 text-xs outline-none"
                        style={{
                          backgroundColor: "var(--bg)",
                          borderColor: "var(--border)",
                          color: "var(--ink)",
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      {(["all", "starred", "compare", "explain"] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setHistoryFilter(f)}
                          className="rounded-full border px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer"
                          style={{
                            backgroundColor:
                              historyFilter === f ? "var(--ai-soft)" : "var(--bg)",
                            borderColor: historyFilter === f ? "var(--ai)" : "var(--border)",
                            color: historyFilter === f ? "var(--ai)" : "var(--ink-muted)",
                          }}
                        >
                          {f === "starred" ? "★ Starred" : f}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredHistory.length === 0 ? (
                    <div
                      className="rounded-xl border border-dashed p-6 text-center text-xs"
                      style={{ borderColor: "var(--border-strong)", color: "var(--ink-muted)" }}
                    >
                      No saved AI insights yet. Every <strong>AI Compare</strong> and{" "}
                      <strong>Explain</strong> run is automatically archived here so you never lose a good insight.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredHistory.map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-2xl border p-3.5 space-y-2.5"
                          style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                <span
                                  className="rounded-full px-2 py-0.5 font-semibold uppercase"
                                  style={{
                                    backgroundColor:
                                      entry.kind === "compare"
                                        ? "var(--ai-soft)"
                                        : "var(--accent-soft)",
                                    color:
                                      entry.kind === "compare"
                                        ? "var(--ai)"
                                        : "var(--accent-ink)",
                                  }}
                                >
                                  {entry.lensLabel || entry.kind}
                                </span>
                                <span
                                  className="inline-flex items-center gap-0.5"
                                  style={{ color: "var(--ink-soft)" }}
                                >
                                  <Clock className="h-2.5 w-2.5" />
                                  {formatRelativeTime(entry.createdAt)}
                                </span>
                                <span style={{ color: "var(--ink-soft)" }}>· {entry.modelUsed}</span>
                              </div>
                              <p className="text-xs font-semibold leading-snug pt-0.5">
                                {entry.question}
                              </p>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => onToggleStarHistory(entry.id, !entry.starred)}
                                title={entry.starred ? "Unstar" : "Star insight (never auto-pruned)"}
                                className="p-1 rounded-lg cursor-pointer"
                                style={{ color: entry.starred ? "var(--warn)" : "var(--ink-soft)" }}
                              >
                                <Star
                                  className="h-3.5 w-3.5"
                                  fill={entry.starred ? "currentColor" : "none"}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePinEntry(entry)}
                                title="Pin this insight to Compare Board"
                                className="p-1 rounded-lg cursor-pointer"
                                style={{
                                  color:
                                    pinnedEntryId === entry.id ? "var(--accent)" : "var(--warm)",
                                }}
                              >
                                <Pin className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteHistory(entry.id)}
                                title="Delete history entry"
                                className="p-1 rounded-lg cursor-pointer opacity-60 hover:opacity-100"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Clickable Source Chips */}
                          {entry.items.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {entry.items.map((ref, i) => (
                                <button
                                  key={`${entry.id}-src-${i}`}
                                  type="button"
                                  onClick={() => {
                                    if (ref.paperId !== "note-only") {
                                      setOpen(false);
                                      onJumpToSourceRef(ref);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] cursor-pointer hover:opacity-80"
                                  style={{
                                    backgroundColor: "var(--bg-elevated)",
                                    borderColor: "var(--border)",
                                    color: "var(--ink-muted)",
                                  }}
                                >
                                  {renderKindIcon(ref.kind)}
                                  <span className="max-w-[160px] truncate">{ref.title}</span>
                                  {ref.paperId !== "note-only" && (
                                    <CornerUpRight className="h-2.5 w-2.5 opacity-60" />
                                  )}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="text-xs leading-relaxed pt-0.5">
                            <RichMathText text={entry.answer} markdown />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
