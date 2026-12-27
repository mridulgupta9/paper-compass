"use client";

import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerUpRight,
  ExternalLink,
  FileText,
  HelpCircle,
  Highlighter,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  MessageSquarePlus,
  Pin,
  RefreshCw,
  Search,
  Sparkles,
  Table2,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildDeterministicAbstractDigest,
  buildDeterministicSectionDigest,
  buildDeterministicTrimPlan,
  enforceSafeFoldedParagraphs,
  enforceTightKeepSentences,
  splitVerbatimSentences,
} from "@/lib/digest";
import type {
  AcronymEntry,
  CompareBasketItem,
  PaperAnnotation,
  PaperFigure,
  PaperParagraph,
  PaperRecord,
  PaperSection,
  PinItem,
  SymbolEntry,
} from "@/lib/types";
import { RichMathText } from "./RichMathText";
import type { ReadingFont, ReadingSize } from "./SettingsModal";

export type ReadingDepth = "summary" | "sent" | "para" | "full";

export interface PinDraftPayload {
  sourceKey: string;
  kind: "excerpt" | "figure" | "table" | "equation";
  title: string;
  content: string;
  imageUrl?: string;
  imageUrls?: string[];
  tableHtml?: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
}

export interface ReaderJumpTarget {
  kind: "paragraph" | "figure" | "section";
  id?: string;
  label?: string;
  nonce: number;
}

export interface ExplainTargetPayload {
  kind: "figure" | "table" | "excerpt" | "equation";
  title: string;
  sectionLabel: string;
  excerpt: string;
  question?: string;
  imageUrl?: string;
  tableHtml?: string;
  sectionId?: string;
  paragraphId?: string;
}

interface PaperReaderProps {
  paper: PaperRecord;
  pins: PinItem[];
  compareBasketKeys: Set<string>;
  font: ReadingFont;
  fontSize: ReadingSize;
  activeParagraphId: string | null;
  jumpTarget?: ReaderJumpTarget | null;
  hasAiKey: boolean;
  generatingDigest: boolean;
  digestError?: string | null;
  onGenerateDigest: () => void;
  onOpenSettings: () => void;
  onUpdatePaperAnnotations: (
    patch: {
      annotations?: PaperAnnotation[];
      highlightedParagraphIds?: string[];
    }
  ) => void;
  onCycleReadStatus: () => void;
  onSelectCitation: (refKey: string) => void;
  onTogglePinItem: (item: PinDraftPayload, existingPinId?: string) => void;
  onToggleCompareItem: (item: CompareBasketItem) => void;
  onExplainItem: (target: ExplainTargetPayload) => void;
}

const DEPTH_LABELS: Record<ReadingDepth, string> = {
  summary: "Sum",
  sent: "Sent",
  para: "Para",
  full: "Full",
};

/**
 * Ensures bare LaTeX symbols returned by an LLM (e.g. "\alpha", "\hat{y}^T_t", "p_{th}", "W_{t+1}")
 * always render cleanly through KaTeX even if the model omitted surrounding $...$ signs.
 */
function formatSymbolForRichMath(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (s.includes("$") || s.includes("\\(") || s.includes("[[MATH:")) return s;
  if (/[\\_^\{}]/.test(s) || /^[a-zA-Z][a-zA-Z0-9']{0,2}$/.test(s)) {
    return `$${s}$`;
  }
  return s;
}

const SIZE_CLASSES: Record<ReadingSize, string> = {
  sm: "text-[14.5px] leading-[1.72]",
  md: "text-[16px] leading-[1.8]",
  lg: "text-[18px] leading-[1.85]",
};

export function PaperReader({
  paper,
  pins,
  compareBasketKeys,
  font,
  fontSize,
  activeParagraphId,
  jumpTarget,
  hasAiKey,
  generatingDigest,
  digestError,
  onGenerateDigest,
  onOpenSettings,
  onUpdatePaperAnnotations,
  onCycleReadStatus,
  onSelectCitation,
  onTogglePinItem,
  onToggleCompareItem,
  onExplainItem,
}: PaperReaderProps) {
  const [viewMode, setViewMode] = useState<"reflow" | "pdf">("reflow");
  const [globalDepth, setGlobalDepth] = useState<ReadingDepth>("summary");
  const [sectionDepths, setSectionDepths] = useState<Record<string, ReadingDepth>>({});
  const [abstractDepthOverride, setAbstractDepthOverride] = useState<ReadingDepth | null>(null);
  const [selectedParagraphId, setSelectedParagraphId] = useState<string | null>(null);

  // Per-item unfold overrides for delete-only folded paragraphs & trimmed sentences
  const [unfoldedParaIds, setUnfoldedParaIds] = useState<Record<string, boolean>>({});
  const [unfoldedSentenceParaIds, setUnfoldedSentenceParaIds] = useState<Record<string, boolean>>({});
  const [abstractSentencesUnfolded, setAbstractSentencesUnfolded] = useState(false);

  const [showFiguresDrawer, setShowFiguresDrawer] = useState(false);
  const [activeFigureIdx, setActiveFigureIdx] = useState(0);
  const [figuresViewStyle, setFiguresViewStyle] = useState<"single" | "grid">("single");
  const figSwipeStartX = useRef<number | null>(null);
  const [showCheatSheetModal, setShowCheatSheetModal] = useState(false);
  const [cheatSheetQuery, setCheatSheetQuery] = useState("");
  const [openDepthMenuId, setOpenDepthMenuId] = useState<string | null>(null);
  const [showNotesDrawer, setShowNotesDrawer] = useState(false);
  const [notesFilter, setNotesFilter] = useState<"all" | "question" | "comment">("all");
  const [copiedNotes, setCopiedNotes] = useState(false);

  // Inline figure/table, acronym, and variable/symbol peek without losing scroll position
  const [peekFigure, setPeekFigure] = useState<PaperFigure | null>(null);
  const [peekAcronym, setPeekAcronym] = useState<AcronymEntry | null>(null);
  const [peekSymbols, setPeekSymbols] = useState<{
    matches: SymbolEntry[];
    rawExpr: string;
  } | null>(null);

  // Question / Comment composer modal
  const [annotationDraft, setAnnotationDraft] = useState<{
    kind: "question" | "comment";
    text: string;
    sectionId?: string;
    sectionLabel: string;
    paragraphId?: string;
    excerpt?: string;
  } | null>(null);

  const [pulsingFigureId, setPulsingFigureId] = useState<string | null>(null);

  // Hydrate preferred default reading depth ("summary" by default!)
  useEffect(() => {
    try {
      const saved = localStorage.getItem("pc-read-depth") as ReadingDepth | null;
      if (saved && ["summary", "sent", "para", "full"].includes(saved)) {
        setGlobalDepth(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const changeGlobalDepth = (next: ReadingDepth) => {
    setGlobalDepth(next);
    setSectionDepths({});
    setAbstractDepthOverride(null);
    setUnfoldedParaIds({});
    setUnfoldedSentenceParaIds({});
    setAbstractSentencesUnfolded(false);
    try {
      localStorage.setItem("pc-read-depth", next);
    } catch {
      // ignore
    }
  };

  const getSectionDepth = (secId: string): ReadingDepth => sectionDepths[secId] ?? globalDepth;
  const setSectionDepth = (secId: string, depth: ReadingDepth) => {
    setSectionDepths((prev) => ({ ...prev, [secId]: depth }));
    setCollapsedSections((prev) => (prev[secId] ? { ...prev, [secId]: false } : prev));
  };

  const abstractDepth: ReadingDepth = abstractDepthOverride ?? globalDepth;

  const annotations = paper.userNotes.annotations || [];
  const highlightedIds = useMemo(
    () => new Set(paper.userNotes.highlightedParagraphIds || []),
    [paper.userNotes.highlightedParagraphIds]
  );

  const toggleParagraphHighlight = (paragraphId: string) => {
    const current = paper.userNotes.highlightedParagraphIds || [];
    const next = current.includes(paragraphId)
      ? current.filter((id) => id !== paragraphId)
      : [...current, paragraphId];
    onUpdatePaperAnnotations({ highlightedParagraphIds: next });
  };

  const handleSaveAnnotation = () => {
    if (!annotationDraft || !annotationDraft.text.trim()) return;
    const item: PaperAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: annotationDraft.kind,
      text: annotationDraft.text.trim(),
      sectionId: annotationDraft.sectionId,
      sectionLabel: annotationDraft.sectionLabel,
      paragraphId: annotationDraft.paragraphId,
      excerpt: annotationDraft.excerpt?.slice(0, 240),
      resolved: false,
      createdAt: new Date().toISOString(),
    };
    onUpdatePaperAnnotations({ annotations: [item, ...annotations] });
    setAnnotationDraft(null);
  };

  const handleToggleResolveAnnotation = (annId: string) => {
    onUpdatePaperAnnotations({
      annotations: annotations.map((a) =>
        a.id === annId ? { ...a, resolved: !a.resolved } : a
      ),
    });
  };

  const handleDeleteAnnotation = (annId: string) => {
    onUpdatePaperAnnotations({
      annotations: annotations.filter((a) => a.id !== annId),
    });
  };

  const handleCopyAnnotationsMarkdown = async () => {
    const lines = [
      `# Questions & Notes — ${paper.title}${paper.arxivId ? ` (arXiv:${paper.arxivId})` : ""}`,
      "",
      ...annotations.map(
        (a) =>
          `- ${a.kind === "question" ? (a.resolved ? "✅ [Resolved Q]" : "❓ [Question]") : "💬 [Note]"} **(${a.sectionLabel})**: ${a.text}${
            a.excerpt ? `\n  > "${a.excerpt.slice(0, 160)}…"` : ""
          }`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedNotes(true);
      setTimeout(() => setCopiedNotes(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  // Live scroll-spy for active section pill + per-section collapse state
  const [activeSectionId, setActiveSectionId] = useState<string | null>(
    paper.sections[0]?.id || null
  );
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  // Reset per-paper local UI state cleanly when switching papers
  useEffect(() => {
    setCollapsedSections({});
    setSectionDepths({});
    setAbstractDepthOverride(null);
    setUnfoldedParaIds({});
    setUnfoldedSentenceParaIds({});
    setAbstractSentencesUnfolded(false);
    setSelectedParagraphId(null);
    setPeekFigure(null);
    setPeekAcronym(null);
    setPeekSymbols(null);
    setShowFiguresDrawer(false);
    setActiveFigureIdx(0);
    setActiveSectionId(paper.sections[0]?.id || null);
  }, [paper.id, paper.sections]);

  // Keyboard navigation inside floating Figures & Tables carousel
  useEffect(() => {
    if (!showFiguresDrawer || paper.figures.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowFiguresDrawer(false);
      } else if (figuresViewStyle === "single" && e.key === "ArrowRight") {
        e.preventDefault();
        setActiveFigureIdx((idx) => (idx + 1) % paper.figures.length);
      } else if (figuresViewStyle === "single" && e.key === "ArrowLeft") {
        e.preventDefault();
        setActiveFigureIdx((idx) => (idx - 1 + paper.figures.length) % paper.figures.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showFiguresDrawer, figuresViewStyle, paper.figures.length]);

  // Track which section is currently in view as the user scrolls
  useEffect(() => {
    if (viewMode !== "reflow" || paper.sections.length === 0) return;
    const updateActiveSection = () => {
      let current = paper.sections[0]?.id || null;
      const threshold = 160;
      for (const sec of paper.sections) {
        const el = document.getElementById(`sec-${sec.id}`);
        if (!el) continue;
        const top = el.getBoundingClientRect().top;
        if (top <= threshold) {
          current = sec.id;
        } else {
          break;
        }
      }
      setActiveSectionId(current);
    };
    updateActiveSection();
    window.addEventListener("scroll", updateActiveSection, { passive: true });
    return () => window.removeEventListener("scroll", updateActiveSection);
  }, [paper.sections, viewMode]);

  const expandSection = (secId?: string) => {
    if (!secId) return;
    setCollapsedSections((prev) => (prev[secId] ? { ...prev, [secId]: false } : prev));
  };

  const toggleSectionCollapse = (secId: string) => {
    setCollapsedSections((prev) => ({ ...prev, [secId]: !prev[secId] }));
  };

  // In-paper exact-word / phrase Find bar
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [exactWordSearch, setExactWordSearch] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim();
    if (q.length < 2) return [];
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(exactWordSearch ? `\\b${escaped}\\b` : escaped, "i");
    const hits: Array<{ paragraphId: string; sectionLabel: string }> = [];
    for (const sec of paper.sections) {
      for (const p of sec.paragraphs) {
        if (p.text.startsWith("### ")) continue;
        const plain = p.text
          .replace(/\[\[CITE:[^:]+:([^\]]+)\]\]/g, "[$1]")
          .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$1");
        if (rx.test(plain)) {
          hits.push({ paragraphId: p.id, sectionLabel: `§${sec.number}` });
        }
      }
    }
    return hits;
  }, [paper.sections, searchQuery, exactWordSearch]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [searchQuery, exactWordSearch, paper.id]);

  const jumpToSearchMatch = (nextIdx: number) => {
    if (searchMatches.length === 0) return;
    const wrapped = ((nextIdx % searchMatches.length) + searchMatches.length) % searchMatches.length;
    setActiveMatchIdx(wrapped);
    setViewMode("reflow");
    const target = searchMatches[wrapped];
    const ownerSec = paper.sections.find((s) =>
      s.paragraphs.some((p) => p.id === target.paragraphId)
    );
    if (ownerSec) {
      expandSection(ownerSec.id);
      setSectionDepths((prev) => ({ ...prev, [ownerSec.id]: "full" }));
    }
    setUnfoldedParaIds((prev) => ({ ...prev, [target.paragraphId]: true }));
    setUnfoldedSentenceParaIds((prev) => ({ ...prev, [target.paragraphId]: true }));
    setTimeout(() => {
      const el = document.getElementById(`para-${target.paragraphId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 65);
  };

  useEffect(() => {
    if (!activeParagraphId) return;
    setViewMode("reflow");
    const ownerSec = paper.sections.find((s) =>
      s.paragraphs.some((p) => p.id === activeParagraphId)
    );
    if (ownerSec) {
      expandSection(ownerSec.id);
      setSectionDepths((prev) => ({ ...prev, [ownerSec.id]: "full" }));
    }
    setUnfoldedParaIds((prev) => ({ ...prev, [activeParagraphId]: true }));
    setUnfoldedSentenceParaIds((prev) => ({ ...prev, [activeParagraphId]: true }));
    const scrollNow = () => {
      const el = document.getElementById(`para-${activeParagraphId}`);
      if (el) {
        el.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "center" });
      }
    };
    const t1 = setTimeout(scrollNow, 60);
    const t2 = setTimeout(scrollNow, 260);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [activeParagraphId, paper.sections]);

  useEffect(() => {
    if (!jumpTarget) return;
    setViewMode("reflow");
    // Auto-expand any collapsed section containing the target figure/section
    if (jumpTarget.kind === "figure") {
      const norm = jumpTarget.label?.trim().toLowerCase() || "";
      const fig = paper.figures.find(
        (f) =>
          (jumpTarget.id && f.id === jumpTarget.id) ||
          (norm && (f.label.trim().toLowerCase() === norm || norm.startsWith(f.label.trim().toLowerCase())))
      );
      if (fig?.sectionId) expandSection(fig.sectionId);
    } else if (jumpTarget.id) {
      expandSection(jumpTarget.id);
      expandSection(jumpTarget.id.split(".")[0]);
    }
    const resolveAndScroll = (behavior: ScrollBehavior, triggerPulse: boolean) => {
      let targetEl: HTMLElement | null = null;
      let matchedFigId: string | null = null;

      if (jumpTarget.kind === "figure") {
        if (jumpTarget.id) {
          targetEl = document.getElementById(`fig-${jumpTarget.id}`);
          if (targetEl) matchedFigId = jumpTarget.id;
        }
        if (!targetEl && jumpTarget.label) {
          const norm = jumpTarget.label.trim().toLowerCase();
          const fig = paper.figures.find(
            (f) => f.label.trim().toLowerCase() === norm || norm.startsWith(f.label.trim().toLowerCase())
          );
          if (fig) {
            targetEl = document.getElementById(`fig-${fig.id}`);
            matchedFigId = fig.id;
          }
        }
      }

      if (!targetEl && jumpTarget.kind === "paragraph" && jumpTarget.id) {
        targetEl = document.getElementById(`para-${jumpTarget.id}`);
      }

      if (!targetEl && jumpTarget.id) {
        targetEl =
          document.getElementById(`sec-${jumpTarget.id}`) ||
          document.getElementById(`sec-${jumpTarget.id.split(".")[0]}`);
      }

      if (targetEl) {
        targetEl.scrollIntoView({ behavior, block: "center" });
        if (triggerPulse && matchedFigId) {
          setPulsingFigureId(null);
          setTimeout(() => setPulsingFigureId(matchedFigId), 20);
        }
      }
    };

    const t1 = setTimeout(() => resolveAndScroll("instant" as ScrollBehavior, true), 60);
    const t2 = setTimeout(() => resolveAndScroll("smooth", false), 320);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [jumpTarget, paper.id, paper.figures]);

  // Persistent check against live topic pins (matches by sourceKey, or fallback by paperId + title/paragraphId)
  const findExistingPin = (sourceKey: string, fallbackTitle?: string, fallbackParaId?: string) => {
    return pins.find(
      (p) =>
        p.sourceKey === sourceKey ||
        (p.paperId === paper.id &&
          ((fallbackParaId && p.paragraphId === fallbackParaId) ||
            (!fallbackParaId && fallbackTitle && p.title === fallbackTitle)))
    );
  };

  const symbolEntries = paper.readingDigest?.symbols || [];
  const totalGlossaryCount = paper.acronyms.length + symbolEntries.length;
  const openQuestionCount = annotations.filter((a) => a.kind === "question" && !a.resolved).length;

  const handlePeekSymbols = (matches: SymbolEntry[], rawExpr: string) => {
    setPeekAcronym(null);
    setPeekSymbols({ matches, rawExpr });
  };

  const renderParagraphTokens = (p: PaperParagraph) => (
    <RichMathText
      text={p.text}
      displayEquation={Boolean(p.isEquation)}
      highlightQuery={searchOpen ? searchQuery : undefined}
      exactWord={exactWordSearch}
      references={paper.references}
      onSelectCitation={onSelectCitation}
      figures={paper.figures}
      onPeekFigure={(fig) => setPeekFigure(fig)}
      acronyms={paper.acronyms}
      onPeekAcronym={(acr) => {
        setPeekSymbols(null);
        setPeekAcronym(acr);
      }}
      symbols={symbolEntries}
      onPeekSymbols={handlePeekSymbols}
    />
  );

  // Deterministic fallback digests & delete-only trim plan (works instantly even without an API key!)
  const detAbstract = useMemo(() => buildDeterministicAbstractDigest(paper), [paper]);
  const detSections = useMemo(() => {
    const map: Record<string, ReturnType<typeof buildDeterministicSectionDigest>> = {};
    for (const s of paper.sections) {
      map[s.id] = buildDeterministicSectionDigest(s);
    }
    return map;
  }, [paper.sections]);
  const detTrim = useMemo(() => buildDeterministicTrimPlan(paper), [paper]);

  const hasAiDigest = Boolean(paper.readingDigest);
  const hasAiTrim = Boolean(
    paper.readingDigest &&
      ((paper.readingDigest.foldedParagraphs &&
        Object.keys(paper.readingDigest.foldedParagraphs).length > 0) ||
        (paper.readingDigest.keepSentences &&
          Object.keys(paper.readingDigest.keepSentences).length > 0))
  );

  const activeFoldedMap = useMemo(() => {
    const raw =
      hasAiTrim && paper.readingDigest?.foldedParagraphs
        ? paper.readingDigest.foldedParagraphs
        : detTrim.foldedParagraphs;
    return enforceSafeFoldedParagraphs(paper, raw);
  }, [paper, hasAiTrim, paper.readingDigest?.foldedParagraphs, detTrim.foldedParagraphs]);

  const activeKeepSentencesMap = useMemo(
    () =>
      enforceTightKeepSentences(
        paper,
        hasAiTrim ? paper.readingDigest?.keepSentences : undefined,
        detTrim.keepSentences
      ),
    [paper, hasAiTrim, paper.readingDigest?.keepSentences, detTrim.keepSentences]
  );

  const activeAbstractKeep = useMemo(() => {
    const sents = splitVerbatimSentences(paper.abstract);
    const raw = paper.readingDigest?.abstractKeepSentences?.length
      ? paper.readingDigest.abstractKeepSentences
      : detTrim.abstractKeepSentences;
    const maxAbs = Math.min(2, Math.max(1, sents.length - 1));
    return raw.slice(0, maxAbs);
  }, [paper.abstract, paper.readingDigest?.abstractKeepSentences, detTrim.abstractKeepSentences]);

  // Compute real % effective length reduction for Sent Trim (all paras kept, trimmed to 1-2 sents) vs Para Trim (filler paras folded, kept paras intact)
  const trimStats = useMemo(() => {
    let totalChars = 0;
    let paraKeptChars = 0;
    let sentKeptChars = 0;
    for (const sec of paper.sections) {
      for (const p of sec.paragraphs) {
        if (p.text.startsWith("### ") || p.isEquation) continue;
        const len = p.text.length;
        totalChars += len;
        if (!activeFoldedMap[p.id]) {
          paraKeptChars += len;
        }
        const sents = splitVerbatimSentences(p.text);
        const keep = activeKeepSentencesMap[p.id];
        if (keep && keep.length > 0 && keep.length < sents.length) {
          sentKeptChars += keep.reduce((acc, idx) => acc + (sents[idx]?.length || 0), 0);
        } else {
          sentKeptChars += len;
        }
      }
    }
    const paraCutPct = totalChars > 0 ? Math.max(0, Math.round((1 - paraKeptChars / totalChars) * 100)) : 0;
    const sentCutPct = totalChars > 0 ? Math.max(0, Math.round((1 - sentKeptChars / totalChars) * 100)) : 0;
    return { paraCutPct, sentCutPct };
  }, [paper.sections, activeFoldedMap, activeKeepSentencesMap]);

  // Render a verbatim text block with sentence-level delete-only compact [··· +N] pills!
  const renderSentenceTrimmedVerbatim = (
    rawText: string,
    keepIndices: number[] | undefined,
    isUnfolded: boolean,
    onUnfold: () => void,
    onRefold: () => void,
    keyPrefix: string
  ) => {
    const sents = splitVerbatimSentences(rawText);
    if (!keepIndices || keepIndices.length === 0 || keepIndices.length >= sents.length) {
      return (
        <RichMathText
          text={rawText}
          highlightQuery={searchOpen ? searchQuery : undefined}
          exactWord={exactWordSearch}
          references={paper.references}
          onSelectCitation={onSelectCitation}
          figures={paper.figures}
          onPeekFigure={(fig) => setPeekFigure(fig)}
          acronyms={paper.acronyms}
          onPeekAcronym={(acr) => {
            setPeekSymbols(null);
            setPeekAcronym(acr);
          }}
          symbols={symbolEntries}
          onPeekSymbols={handlePeekSymbols}
        />
      );
    }

    if (isUnfolded) {
      return (
        <span>
          <RichMathText
            text={rawText}
            highlightQuery={searchOpen ? searchQuery : undefined}
            exactWord={exactWordSearch}
            references={paper.references}
            onSelectCitation={onSelectCitation}
            figures={paper.figures}
            onPeekFigure={(fig) => setPeekFigure(fig)}
            acronyms={paper.acronyms}
            onPeekAcronym={(acr) => {
              setPeekSymbols(null);
              setPeekAcronym(acr);
            }}
            symbols={symbolEntries}
            onPeekSymbols={handlePeekSymbols}
          />{" "}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRefold();
            }}
            className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-sans font-medium align-baseline cursor-pointer hover:opacity-80"
            style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-soft)" }}
          >
            Re-trim
          </button>
        </span>
      );
    }

    const keepSet = new Set(keepIndices);
    const nodes: React.ReactNode[] = [];
    let skippedRun = 0;

    const flushSkipped = (posKey: string) => {
      if (skippedRun <= 0) return;
      const count = skippedRun;
      skippedRun = 0;
      nodes.push(
        <button
          key={`${keyPrefix}-skip-${posKey}`}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUnfold();
          }}
          title={`Tap to reveal ${count} trimmed sentence${count > 1 ? "s" : ""} in this paragraph`}
          className="mx-1 inline-flex items-center rounded-full border px-1.5 py-0 text-[11px] font-sans font-medium align-baseline cursor-pointer hover:opacity-85 transition-opacity"
          style={{
            backgroundColor: "var(--bg-subtle)",
            borderColor: "var(--border-strong)",
            color: "var(--ink-muted)",
          }}
        >
          ··· +{count}
        </button>
      );
    };

    sents.forEach((sent, idx) => {
      if (keepSet.has(idx)) {
        flushSkipped(String(idx));
        if (nodes.length > 0) nodes.push(" ");
        nodes.push(
          <RichMathText
            key={`${keyPrefix}-s-${idx}`}
            text={sent}
            highlightQuery={searchOpen ? searchQuery : undefined}
            exactWord={exactWordSearch}
            references={paper.references}
            onSelectCitation={onSelectCitation}
            figures={paper.figures}
            onPeekFigure={(fig) => setPeekFigure(fig)}
            acronyms={paper.acronyms}
            onPeekAcronym={(acr) => {
              setPeekSymbols(null);
              setPeekAcronym(acr);
            }}
            symbols={symbolEntries}
            onPeekSymbols={handlePeekSymbols}
          />
        );
      } else {
        skippedRun++;
      }
    });
    flushSkipped("end");

    return <span>{nodes}</span>;
  };

  const jumpToSection = (secId: string) => {
    setViewMode("reflow");
    expandSection(secId);
    setActiveSectionId(secId);
    setTimeout(() => {
      const el = document.getElementById(`sec-${secId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 45);
  };

  const renderFigureCard = (fig: PaperFigure, keyPrefix = "drawer") => {
    const sourceKey = `${paper.id}:fig:${fig.id}`;
    const existingPin = findExistingPin(sourceKey, fig.label);
    const isPinned = Boolean(existingPin);
    const mediaList =
      fig.imageUrls && fig.imageUrls.length > 0
        ? fig.imageUrls
        : fig.imageUrl
        ? [fig.imageUrl]
        : [];

    return (
      <div
        key={`${keyPrefix}-${fig.id}`}
        id={keyPrefix === "inline" ? `fig-${fig.id}` : undefined}
        className={`rounded-xl border p-3.5 space-y-2.5 my-2 scroll-mt-28 ${
          keyPrefix === "inline" && pulsingFigureId === fig.id ? "proof-pulse" : ""
        }`}
        style={{
          backgroundColor: "var(--bg)",
          borderColor: isPinned ? "var(--accent)" : "var(--border)",
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {fig.kind === "figure" ? (
              <ImageIcon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            ) : (
              <Table2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--warm)" }} />
            )}
            <span>{fig.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onToggleCompareItem({
                  key: sourceKey,
                  paperId: paper.id,
                  paperTitle: paper.title,
                  kind: fig.kind,
                  title: fig.label,
                  content: fig.caption,
                  imageUrl: mediaList[0],
                  tableHtml: fig.tableHtml,
                  sectionId: fig.sectionId,
                  sectionLabel: fig.label,
                })
              }
              title={
                compareBasketKeys.has(sourceKey)
                  ? "Remove from AI Compare Basket"
                  : "Add this figure/table to AI Compare Basket"
              }
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer hover:opacity-85"
              style={{
                backgroundColor: compareBasketKeys.has(sourceKey)
                  ? "var(--ai)"
                  : "var(--ai-soft)",
                borderColor: "var(--ai)",
                color: compareBasketKeys.has(sourceKey) ? "#ffffff" : "var(--ai)",
              }}
            >
              {compareBasketKeys.has(sourceKey) ? (
                <Check className="h-3 w-3" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              {compareBasketKeys.has(sourceKey) ? "In Compare" : "+ Compare"}
            </button>

            {hasAiKey && (
              <button
                type="button"
                onClick={() =>
                  onExplainItem({
                    kind: fig.kind,
                    title: fig.label,
                    sectionLabel: fig.label,
                    excerpt: fig.caption,
                    imageUrl: mediaList[0],
                    tableHtml: fig.tableHtml,
                    sectionId: fig.sectionId,
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer hover:opacity-85"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border)",
                  color: "var(--ai)",
                }}
              >
                Explain
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onTogglePinItem(
                  {
                    sourceKey,
                    kind: fig.kind,
                    title: fig.label,
                    content: fig.caption,
                    imageUrl: mediaList[0],
                    imageUrls: mediaList.length > 0 ? mediaList : undefined,
                    tableHtml: fig.tableHtml,
                    sectionId: fig.sectionId,
                    sectionLabel: fig.label,
                  },
                  existingPin?.id
                )
              }
              title={isPinned ? "Click to remove from Compare Pinboard" : "Pin to Compare Pinboard"}
              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-all hover:opacity-85 cursor-pointer shrink-0"
              style={{
                backgroundColor: isPinned ? "var(--accent)" : "var(--bg-elevated)",
                borderColor: isPinned ? "var(--accent)" : "var(--border)",
                color: isPinned ? "#ffffff" : "var(--ink)",
              }}
            >
              {isPinned ? <Check className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              {isPinned ? "Pinned" : "Pin to Board"}
            </button>
          </div>
        </div>

        {mediaList.length > 0 && (
          <div
            className={`rounded-lg overflow-hidden border p-2.5 grid gap-2 ${
              mediaList.length > 1 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
            }`}
            style={{ backgroundColor: "#faf8f4", borderColor: "var(--border)" }}
          >
            {mediaList.map((url, idx) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`${fig.id}-img-${idx}`}
                src={`/api/image?url=${encodeURIComponent(url)}`}
                alt={`${fig.label} panel ${idx + 1}`}
                className="w-full max-h-80 object-contain mx-auto"
              />
            ))}
          </div>
        )}

        {fig.tableHtml && (
          <div
            className="paper-table-wrap rounded-lg border p-2"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--bg-elevated)" }}
            dangerouslySetInnerHTML={{ __html: fig.tableHtml }}
          />
        )}

        <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
          <RichMathText text={fig.caption} />
        </p>
      </div>
    );
  };

  // Group figures by sectionId so they appear naturally inline inside the paper!
  const figuresBySection = new Map<string, PaperFigure[]>();
  const orphanFigures: PaperFigure[] = [];
  const sectionIdSet = new Set(paper.sections.map((s) => s.id));

  for (const fig of paper.figures) {
    if (fig.sectionId && sectionIdSet.has(fig.sectionId)) {
      const list = figuresBySection.get(fig.sectionId) || [];
      list.push(fig);
      figuresBySection.set(fig.sectionId, list);
    } else {
      orphanFigures.push(fig);
    }
  }

  const fontClass = font === "serif" ? "font-reading-serif" : "font-reading-sans";
  const abstractKey = `${paper.id}:abstract`;
  const abstractPin = findExistingPin(abstractKey, "Abstract");

  return (
    <div className="space-y-4">
      {/* Paper Header Card */}
      <div
        className="rounded-2xl border p-4 sm:p-6 space-y-3"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {paper.arxivId && (
            <span
              className="font-mono-code rounded-md px-2 py-0.5 font-medium"
              style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
            >
              arXiv:{paper.arxivId}
            </span>
          )}
          <span
            className="rounded-md px-2 py-0.5 font-medium"
            style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
          >
            {paper.year}
            {paper.venue ? ` · ${paper.venue}` : ""}
          </span>

          <div className="ml-auto flex items-center gap-1.5">
            {(() => {
              const pass = paper.userNotes.readPass || 0;
              const isRead = pass >= 2;
              const isSkimmed = pass === 1;
              return (
                <button
                  type="button"
                  onClick={onCycleReadStatus}
                  title="Tap to cycle status: To Read → Skimmed → Read (syncs with Reading List)"
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium cursor-pointer hover:opacity-85"
                  style={{
                    backgroundColor: isRead
                      ? "var(--accent)"
                      : isSkimmed
                      ? "var(--warm-soft)"
                      : "var(--bg)",
                    borderColor: isRead
                      ? "var(--accent)"
                      : isSkimmed
                      ? "var(--warm)"
                      : "var(--border)",
                    color: isRead ? "#ffffff" : isSkimmed ? "var(--warm)" : "var(--ink-muted)",
                  }}
                >
                  {isRead && <Check className="h-3 w-3" />}
                  {isRead ? "Read" : isSkimmed ? "Skimmed" : "To Read"}
                </button>
              );
            })()}
            {hasAiDigest && hasAiKey && (
              <button
                type="button"
                disabled={generatingDigest}
                onClick={onGenerateDigest}
                title="AI Reading Guide ready — tap to regenerate"
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer hover:opacity-80 disabled:opacity-50"
                style={{ backgroundColor: "var(--ai-soft)", color: "var(--ai)" }}
              >
                {generatingDigest ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-2.5 w-2.5" />
                )}
                AI Guide
              </button>
            )}
            {paper.pdfUrl && (
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === "pdf" ? "reflow" : "pdf"))}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                style={{
                  backgroundColor: viewMode === "pdf" ? "var(--accent)" : "var(--bg)",
                  borderColor: viewMode === "pdf" ? "var(--accent)" : "var(--border)",
                  color: viewMode === "pdf" ? "#ffffff" : "var(--ink-muted)",
                }}
              >
                <FileText className="h-3 w-3" />
                {viewMode === "pdf" ? "Reader" : "PDF"}
              </button>
            )}
            {paper.pdfUrl && (
              <a
                href={paper.pdfUrl}
                target="_blank"
                rel="noreferrer"
                title="Open original arXiv PDF in a new tab"
                className="p-1 rounded-md border hover:opacity-80"
                style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        <h1 className={`text-lg sm:text-2xl font-semibold leading-snug tracking-tight ${fontClass}`}>
          {paper.title}
        </h1>

        <p className="text-xs leading-relaxed line-clamp-2" style={{ color: "var(--ink-muted)" }}>
          {paper.authors.slice(0, 8).join(", ")}
          {paper.authors.length > 8 ? ` +${paper.authors.length - 8} more` : ""}
        </p>

        {/* Single Clear Onboarding Banner ONLY when AI Reading Guide hasn't been generated yet */}
        {!hasAiDigest && (
          <div
            className="rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            <div className="text-xs leading-snug" style={{ color: "var(--ink-muted)" }}>
              <strong style={{ color: "var(--ink)" }}>Quick Auto-Summary</strong>{" "}
              <span className="hidden sm:inline">
                (heuristic preview · 1 click upgrades summaries, delete-only trims & math variables)
              </span>
              <span className="sm:hidden">(heuristic · 1 tap for AI + variables)</span>
            </div>
            {hasAiKey ? (
              <button
                type="button"
                disabled={generatingDigest}
                onClick={onGenerateDigest}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white cursor-pointer hover:opacity-90 disabled:opacity-50 shrink-0"
                style={{ backgroundColor: "var(--ai)" }}
              >
                {generatingDigest ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {generatingDigest ? "Generating (~10s)…" : "Generate AI Guide"}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer shrink-0"
                style={{
                  backgroundColor: "var(--ai-soft)",
                  borderColor: "var(--ai)",
                  color: "var(--ai)",
                }}
              >
                <Sparkles className="h-3 w-3" />
                Add Free Key
              </button>
            )}
          </div>
        )}

        {digestError && (
          <p className="text-xs" style={{ color: "var(--warn)" }}>
            {digestError}
          </p>
        )}
      </div>

      {/* Clean 2-Row Frozen Paper Quick-Bar (Row 1 fits 390px phone with ZERO sideways scrolling!) */}
      <div
        className="sticky z-20 rounded-xl border px-2.5 py-1.5 backdrop-blur-md space-y-1.5 shadow-xs"
        style={{
          top: "calc((var(--pc-header-h, 52px) + 4px) / var(--pc-zoom, 1))",
          backgroundColor: "color-mix(in srgb, var(--bg-elevated) 95%, transparent)",
          borderColor: "var(--border)",
        }}
      >
        {/* Row 1: 4-Mode Reading Dial + Vars Cheat Sheet + Q&A + Find */}
        <div className="flex items-center justify-between gap-1.5">
          <div
            className="inline-flex rounded-lg border p-0.5 shrink-0"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            {(
              [
                { id: "summary", label: "Sum", title: "Plain-English bullet summary" },
                { id: "sent", label: "Sent", title: "Delete-only sentence trim (1-2 verbatim sents/¶)" },
                { id: "para", label: "Para", title: "Delete-only paragraph trim (fold filler ¶)" },
                { id: "full", label: "Full", title: "Full untrimmed paper" },
              ] as const
            ).map((m) => {
              const active = viewMode === "reflow" && globalDepth === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  title={m.title}
                  onClick={() => {
                    setViewMode("reflow");
                    changeGlobalDepth(m.id);
                  }}
                  className="rounded px-2 py-0.5 text-[11px] font-semibold cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--accent)" : "transparent",
                    color: active ? "#ffffff" : "var(--ink-muted)",
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {viewMode === "reflow" && (globalDepth === "sent" || globalDepth === "para") && (
              <span
                className="hidden md:inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
              >
                ~{globalDepth === "sent" ? trimStats.sentCutPct : trimStats.paraCutPct}% shorter · verbatim
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowCheatSheetModal(true)}
              title="Open floating Variable & Acronym Cheat Sheet"
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: symbolEntries.length > 0 ? "var(--ai-soft)" : "var(--bg)",
                borderColor: symbolEntries.length > 0 ? "var(--ai)" : "var(--border)",
                color: symbolEntries.length > 0 ? "var(--ai)" : "var(--ink-muted)",
              }}
            >
              <Tag className="h-3 w-3" />
              <span>Vars</span>
              {totalGlossaryCount > 0 && (
                <span className="font-mono-code text-[10px] opacity-80">{totalGlossaryCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowNotesDrawer((v) => !v)}
              title="Questions & comments saved on this paper"
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor:
                  showNotesDrawer || openQuestionCount > 0 ? "var(--warm-soft)" : "var(--bg)",
                borderColor:
                  showNotesDrawer || openQuestionCount > 0 ? "var(--warm)" : "var(--border)",
                color:
                  showNotesDrawer || openQuestionCount > 0 ? "var(--warm)" : "var(--ink-muted)",
              }}
            >
              <HelpCircle className="h-3 w-3" />
              <span>Q&A</span>
              {annotations.length > 0 && (
                <span className="font-mono-code text-[10px]">{annotations.length}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title="Find exact word or phrase in this paper"
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: searchOpen ? "var(--accent-soft)" : "var(--bg)",
                borderColor: searchOpen ? "var(--accent)" : "var(--border)",
                color: searchOpen ? "var(--accent-ink)" : "var(--ink-muted)",
              }}
            >
              <Search className="h-3 w-3" />
              <span className="hidden sm:inline">Find</span>
              {searchMatches.length > 0 && (
                <span className="font-mono-code text-[10px]">{searchMatches.length}</span>
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Slim Scroll-Spy Section Pills + Figs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {paper.figures.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFiguresDrawer((v) => !v)}
              className="shrink-0 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium cursor-pointer"
              style={{
                backgroundColor: showFiguresDrawer ? "var(--warm-soft)" : "var(--bg)",
                borderColor: showFiguresDrawer ? "var(--warm)" : "var(--border)",
                color: showFiguresDrawer ? "var(--warm)" : "var(--ink-muted)",
              }}
            >
              <Layers className="h-2.5 w-2.5" />
              Figs ({paper.figures.length})
            </button>
          )}

          {paper.sections.map((sec) => {
            const isCurrent = activeSectionId === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => jumpToSection(sec.id)}
                className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer hover:opacity-85"
                style={{
                  backgroundColor: isCurrent ? "var(--accent-soft)" : "var(--bg)",
                  borderColor: isCurrent ? "var(--accent)" : "var(--border)",
                  color: isCurrent ? "var(--accent-ink)" : "var(--ink-muted)",
                }}
              >
                §{sec.number} {sec.title.slice(0, 18)}
                {sec.title.length > 18 ? "…" : ""}
              </button>
            );
          })}
        </div>

        {/* Expandable Exact-Word / Phrase Search Bar */}
        {searchOpen && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: "var(--border)" }}>
            <input
              autoFocus
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  jumpToSearchMatch(e.shiftKey ? activeMatchIdx - 1 : activeMatchIdx + 1);
                } else if (e.key === "Escape") {
                  setSearchOpen(false);
                }
              }}
              placeholder="Find word or phrase in paper…"
              className="flex-1 min-w-[160px] rounded-lg border px-2.5 py-1 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--accent)",
                color: "var(--ink)",
              }}
            />

            <button
              type="button"
              onClick={() => setExactWordSearch((v) => !v)}
              title="Match whole exact word only"
              className="rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: exactWordSearch ? "var(--accent-soft)" : "var(--bg)",
                borderColor: exactWordSearch ? "var(--accent)" : "var(--border)",
                color: exactWordSearch ? "var(--accent-ink)" : "var(--ink-muted)",
              }}
            >
              Exact word
            </button>

            <span className="text-[11px] font-mono-code px-1" style={{ color: "var(--ink-muted)" }}>
              {searchQuery.trim().length < 2
                ? "—"
                : searchMatches.length === 0
                ? "0 hits"
                : `${activeMatchIdx + 1}/${searchMatches.length}`}
            </span>

            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => jumpToSearchMatch(activeMatchIdx - 1)}
              className="p-1 rounded border disabled:opacity-35 cursor-pointer"
              style={{ borderColor: "var(--border)", backgroundColor: "var(--bg)" }}
              title="Previous match (Shift+Enter)"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => jumpToSearchMatch(activeMatchIdx + 1)}
              className="p-1 rounded border disabled:opacity-35 cursor-pointer"
              style={{ borderColor: "var(--border)", backgroundColor: "var(--bg)" }}
              title="Next match (Enter)"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSearchOpen(false);
              }}
              className="p-1 rounded cursor-pointer"
              style={{ color: "var(--ink-muted)" }}
              title="Close find bar"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Floating Questions & Comments Modal (opens cleanly over your current scroll spot!) */}
      {showNotesDrawer &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.45)" }}
            onClick={() => setShowNotesDrawer(false)}
          >
            <div
              className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border p-4 sm:p-5 space-y-3 shadow-xl max-h-[84vh] flex flex-col"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--warm)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className="text-xs sm:text-sm font-semibold uppercase tracking-wide" style={{ color: "var(--warm)" }}>
                    Questions & Comments for Discussion ({annotations.length})
                  </h3>
                  <p className="text-[11px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
                    Saved directly to this paper — copy as Markdown or ask Antigravity to review them anytime.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowNotesDrawer(false);
                      setAnnotationDraft({
                        kind: "question",
                        text: "",
                        sectionLabel: "General Paper Question",
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    + New Q / Note
                  </button>
                  {annotations.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCopyAnnotationsMarkdown}
                      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
                      style={{
                        backgroundColor: copiedNotes ? "var(--accent-soft)" : "var(--bg)",
                        borderColor: copiedNotes ? "var(--accent)" : "var(--border)",
                        color: copiedNotes ? "var(--accent-ink)" : "var(--ink-muted)",
                      }}
                    >
                      {copiedNotes ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedNotes ? "Copied!" : "Copy MD"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowNotesDrawer(false)}
                    className="p-1.5 rounded-lg cursor-pointer"
                    style={{ backgroundColor: "var(--bg-subtle)" }}
                    aria-label="Close questions drawer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {annotations.length > 0 && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {(
                    [
                      { id: "all", label: `All (${annotations.length})` },
                      {
                        id: "question",
                        label: `Questions (${annotations.filter((a) => a.kind === "question").length})`,
                      },
                      {
                        id: "comment",
                        label: `Notes (${annotations.filter((a) => a.kind === "comment").length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setNotesFilter(f.id)}
                      className="rounded-full border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer"
                      style={{
                        backgroundColor: notesFilter === f.id ? "var(--warm-soft)" : "var(--bg)",
                        borderColor: notesFilter === f.id ? "var(--warm)" : "var(--border)",
                        color: notesFilter === f.id ? "var(--warm)" : "var(--ink-muted)",
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              {annotations.length === 0 ? (
                <p className="text-xs py-2 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  No questions or comments on this paper yet. Tap <strong>Q/Note</strong> on any section or tap any paragraph to jot a question to discuss later.
                </p>
              ) : (
                <div className="space-y-2 overflow-y-auto pr-0.5 flex-1">
                  {annotations
                    .filter((a) => notesFilter === "all" || a.kind === notesFilter)
                    .map((ann) => (
                      <div
                        key={ann.id}
                        className="rounded-xl border p-3 space-y-1.5"
                        style={{
                          backgroundColor: "var(--bg)",
                          borderColor: "var(--border)",
                          opacity: ann.resolved ? 0.65 : 1,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold"
                              style={{
                                backgroundColor:
                                  ann.kind === "question" ? "var(--warm-soft)" : "var(--accent-soft)",
                                color: ann.kind === "question" ? "var(--warm)" : "var(--accent-ink)",
                              }}
                            >
                              {ann.kind === "question" ? "Question" : "Comment"}
                            </span>
                            <span className="font-medium" style={{ color: "var(--ink-muted)" }}>
                              {ann.sectionLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleResolveAnnotation(ann.id)}
                              title={ann.resolved ? "Mark open" : "Mark resolved"}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer"
                              style={{
                                backgroundColor: ann.resolved
                                  ? "var(--accent-soft)"
                                  : "var(--bg-subtle)",
                                color: ann.resolved ? "var(--accent-ink)" : "var(--ink-muted)",
                              }}
                            >
                              <Check className="h-3 w-3" />
                              {ann.resolved ? "Done" : "Resolve"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteAnnotation(ann.id)}
                              title="Delete note"
                              className="p-1 rounded cursor-pointer opacity-60 hover:opacity-100"
                              style={{ color: "var(--warm)" }}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <p
                          className={`text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                            ann.resolved ? "line-through" : ""
                          }`}
                        >
                          {ann.text}
                        </p>

                        {ann.excerpt && (
                          <p
                            className="text-[11px] italic line-clamp-2 pl-2 border-l-2"
                            style={{ color: "var(--ink-soft)", borderColor: "var(--border-strong)" }}
                          >
                            “{ann.excerpt}”
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {ann.sectionId && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowNotesDrawer(false);
                                setViewMode("reflow");
                                setSectionDepth(ann.sectionId!, "full");
                                if (ann.paragraphId) {
                                  setUnfoldedParaIds((prev) => ({ ...prev, [ann.paragraphId!]: true }));
                                  setUnfoldedSentenceParaIds((prev) => ({
                                    ...prev,
                                    [ann.paragraphId!]: true,
                                  }));
                                }
                                setTimeout(() => {
                                  const el = document.getElementById(
                                    ann.paragraphId ? `para-${ann.paragraphId}` : `sec-${ann.sectionId}`
                                  );
                                  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
                                }, 60);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline cursor-pointer"
                              style={{ color: "var(--accent)" }}
                            >
                              Jump to context
                              <CornerUpRight className="h-3 w-3" />
                            </button>
                          )}
                          {hasAiKey && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowNotesDrawer(false);
                                const sec = paper.sections.find((s) => s.id === ann.sectionId);
                                const contextText =
                                  ann.excerpt ||
                                  sec?.paragraphs
                                    .slice(0, 4)
                                    .map((p) => p.text)
                                    .join("\n\n") ||
                                  paper.abstract;
                                onExplainItem({
                                  kind: "excerpt",
                                  title: ann.text.slice(0, 48),
                                  sectionLabel: ann.sectionLabel,
                                  excerpt: contextText,
                                  question: ann.text,
                                  sectionId: ann.sectionId,
                                  paragraphId: ann.paragraphId,
                                });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline cursor-pointer"
                              style={{ color: "var(--ai)" }}
                            >
                              <Sparkles className="h-3 w-3" />
                              Ask AI now
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Floating Figures & Tables Carousel Modal (1-by-1 with Swipe / Prev-Next + Grid toggle, zero scroll loss!) */}
      {showFiguresDrawer &&
        paper.figures.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          (() => {
            const totalFigs = paper.figures.length;
            const safeIdx = Math.min(Math.max(activeFigureIdx, 0), totalFigs - 1);
            const currentFig = paper.figures[safeIdx];
            const goPrev = () => setActiveFigureIdx((idx) => (idx - 1 + totalFigs) % totalFigs);
            const goNext = () => setActiveFigureIdx((idx) => (idx + 1) % totalFigs);

            return (
              <div
                className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
                style={{ backgroundColor: "rgba(20, 18, 15, 0.48)" }}
                onClick={() => setShowFiguresDrawer(false)}
              >
                <div
                  className="w-full sm:max-w-3xl rounded-t-2xl sm:rounded-2xl border p-4 sm:p-5 space-y-3 shadow-xl max-h-[88vh] flex flex-col"
                  style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--warm)" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Modal Header */}
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <div className="min-w-0">
                      <h3
                        className="text-xs sm:text-sm font-semibold uppercase tracking-wide flex items-center gap-1.5"
                        style={{ color: "var(--warm)" }}
                      >
                        <Layers className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Figures & Tables{" "}
                          {figuresViewStyle === "single"
                            ? `· ${safeIdx + 1} / ${totalFigs}`
                            : `(${totalFigs})`}
                        </span>
                      </h3>
                      <p className="text-[11px] truncate" style={{ color: "var(--ink-muted)" }}>
                        {figuresViewStyle === "single"
                          ? "Swipe or use Prev / Next — your reading spot stays untouched."
                          : "Tap any chip above to switch back to 1-by-1 view."}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div
                        className="inline-flex rounded-lg border p-0.5"
                        style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                      >
                        <button
                          type="button"
                          onClick={() => setFiguresViewStyle("single")}
                          className="rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                          style={{
                            backgroundColor:
                              figuresViewStyle === "single" ? "var(--accent)" : "transparent",
                            color:
                              figuresViewStyle === "single" ? "#ffffff" : "var(--ink-muted)",
                          }}
                        >
                          1 by 1
                        </button>
                        <button
                          type="button"
                          onClick={() => setFiguresViewStyle("grid")}
                          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                          style={{
                            backgroundColor:
                              figuresViewStyle === "grid" ? "var(--accent)" : "transparent",
                            color: figuresViewStyle === "grid" ? "#ffffff" : "var(--ink-muted)",
                          }}
                        >
                          <LayoutGrid className="h-3 w-3" />
                          All
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowFiguresDrawer(false)}
                        className="p-1.5 rounded-lg cursor-pointer"
                        style={{ backgroundColor: "var(--bg-subtle)" }}
                        aria-label="Close figures viewer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Quick Jump Chips (Fig. 1, Fig. 2, Table 1, ...) */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0">
                    {paper.figures.map((fig, idx) => {
                      const isActive = figuresViewStyle === "single" && idx === safeIdx;
                      return (
                        <button
                          key={`fig-chip-${fig.id}`}
                          type="button"
                          onClick={() => {
                            setActiveFigureIdx(idx);
                            setFiguresViewStyle("single");
                          }}
                          className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition-colors"
                          style={{
                            backgroundColor: isActive ? "var(--warm-soft)" : "var(--bg)",
                            borderColor: isActive ? "var(--warm)" : "var(--border)",
                            color: isActive ? "var(--warm)" : "var(--ink-muted)",
                          }}
                        >
                          {fig.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Body: 1-by-1 Carousel OR All Grid */}
                  {figuresViewStyle === "single" ? (
                    <>
                      <div
                        className="overflow-y-auto flex-1 pr-0.5"
                        onTouchStart={(e) => {
                          if (e.touches.length === 1) {
                            figSwipeStartX.current = e.touches[0].clientX;
                          }
                        }}
                        onTouchEnd={(e) => {
                          if (figSwipeStartX.current === null || e.changedTouches.length === 0) {
                            return;
                          }
                          const dx = e.changedTouches[0].clientX - figSwipeStartX.current;
                          figSwipeStartX.current = null;
                          if (Math.abs(dx) >= 55 && totalFigs > 1) {
                            if (dx < 0) goNext();
                            else goPrev();
                          }
                        }}
                      >
                        {renderFigureCard(currentFig, "carousel")}
                      </div>

                      {/* Bottom Prev / Jump / Next Controls */}
                      <div
                        className="flex items-center justify-between gap-2 pt-2 border-t shrink-0"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <button
                          type="button"
                          disabled={totalFigs <= 1}
                          onClick={goPrev}
                          className="inline-flex items-center gap-1 rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-35 hover:opacity-85"
                          style={{
                            backgroundColor: "var(--bg)",
                            borderColor: "var(--border)",
                            color: "var(--ink)",
                          }}
                        >
                          <ChevronLeft className="h-4 w-4" />
                          Prev
                        </button>

                        <div className="flex flex-col items-center gap-0.5 text-center">
                          <span
                            className="text-xs font-mono-code font-semibold"
                            style={{ color: "var(--ink)" }}
                          >
                            {safeIdx + 1} / {totalFigs}
                          </span>
                          {currentFig.sectionId && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowFiguresDrawer(false);
                                setViewMode("reflow");
                                expandSection(currentFig.sectionId);
                                setSectionDepth(currentFig.sectionId!, "full");
                                setPulsingFigureId(currentFig.id);
                                setTimeout(() => {
                                  const el =
                                    document.getElementById(`fig-${currentFig.id}`) ||
                                    document.getElementById(`sec-${currentFig.sectionId}`);
                                  if (el) {
                                    el.scrollIntoView({ behavior: "smooth", block: "center" });
                                  }
                                }, 65);
                                setTimeout(() => setPulsingFigureId(null), 2600);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline cursor-pointer"
                              style={{ color: "var(--accent)" }}
                            >
                              Jump in paper
                              <CornerUpRight className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={totalFigs <= 1}
                          onClick={goNext}
                          className="inline-flex items-center gap-1 rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-35 hover:opacity-85"
                          style={{
                            backgroundColor: "var(--accent)",
                            borderColor: "var(--accent)",
                            color: "#ffffff",
                          }}
                        >
                          Next
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="overflow-y-auto flex-1 pr-0.5 grid grid-cols-1 md:grid-cols-2 gap-3">
                      {paper.figures.map((fig) => renderFigureCard(fig, "drawer"))}
                    </div>
                  )}
                </div>
              </div>
            );
          })(),
          document.body
        )}

      {/* Original PDF View */}
      {viewMode === "pdf" && paper.pdfUrl ? (
        <div
          className="rounded-2xl border overflow-hidden"
          style={{ borderColor: "var(--border)", backgroundColor: "var(--bg-elevated)" }}
        >
          <div
            className="flex items-center justify-between px-4 py-2.5 border-b text-xs"
            style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
          >
            <span>Original arXiv PDF — exact author typesetting</span>
            <a
              href={paper.pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="underline font-medium"
              style={{ color: "var(--accent)" }}
            >
              Open in new tab
            </a>
          </div>
          <iframe src={paper.pdfUrl} title={paper.title} className="w-full h-[78vh] bg-white" />
        </div>
      ) : (
        /* Progressive Reading Article: Skim -> Summary -> Original per section! */
        <article
          className="rounded-2xl border px-4 py-5 sm:px-8 sm:py-7 space-y-6"
          style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
        >
          {/* Abstract Card with Per-Card Sum | Sent | Para | Full */}
          <div
            className="rounded-xl border p-4 space-y-2.5"
            style={{
              backgroundColor: "var(--bg)",
              borderColor: abstractPin ? "var(--accent)" : "var(--border)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ink-muted)" }}>
                  Abstract
                </span>
                {abstractDepth === "summary" && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: hasAiDigest ? "var(--ai-soft)" : "var(--bg-subtle)",
                      color: hasAiDigest ? "var(--ai)" : "var(--ink-muted)",
                    }}
                  >
                    {hasAiDigest ? "AI Summary" : "Auto-Summary"}
                  </span>
                )}
                {abstractDepth === "sent" && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                  >
                    Delete-Only Verbatim
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <div
                  className="inline-flex rounded-lg border p-0.5"
                  style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
                >
                  {(
                    [
                      { id: "summary", label: "Sum" },
                      { id: "sent", label: "Sent" },
                      { id: "para", label: "Para" },
                      { id: "full", label: "Full" },
                    ] as const
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setAbstractDepthOverride(d.id)}
                      className="rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer"
                      style={{
                        backgroundColor: abstractDepth === d.id ? "var(--accent-soft)" : "transparent",
                        color: abstractDepth === d.id ? "var(--accent-ink)" : "var(--ink-soft)",
                      }}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setAnnotationDraft({
                      kind: "question",
                      text: "",
                      sectionLabel: "Abstract",
                      excerpt: paper.abstract.slice(0, 220),
                    })
                  }
                  title="Write a question or comment on the Abstract"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium hover:opacity-85 cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  <span className="hidden sm:inline">Q/Note</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onTogglePinItem(
                      {
                        sourceKey: abstractKey,
                        kind: "excerpt",
                        title: "Abstract",
                        content: paper.abstract,
                        sectionLabel: "Abstract",
                      },
                      abstractPin?.id
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium hover:opacity-85 cursor-pointer"
                  style={{
                    backgroundColor: abstractPin ? "var(--accent)" : "var(--bg-subtle)",
                    color: abstractPin ? "#ffffff" : "var(--ink-muted)",
                  }}
                >
                  {abstractPin ? <Check className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                  {abstractPin ? "Pinned" : "Pin"}
                </button>
              </div>
            </div>

            {abstractDepth === "summary" ? (
              <div className="space-y-2 max-w-[68ch]">
                <ul className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed">
                  {(paper.readingDigest?.abstractSummary.length
                    ? paper.readingDigest.abstractSummary
                    : detAbstract.summaryBullets
                  ).map((b, i) => (
                    <li key={`abs-b-${i}`}>
                      <RichMathText
                        text={b}
                        markdown
                        figures={paper.figures}
                        onPeekFigure={(fig) => setPeekFigure(fig)}
                        acronyms={paper.acronyms}
                        onPeekAcronym={(acr) => {
                          setPeekSymbols(null);
                          setPeekAcronym(acr);
                        }}
                        symbols={symbolEntries}
                        onPeekSymbols={handlePeekSymbols}
                      />
                    </li>
                  ))}
                </ul>
                <div className="flex items-center gap-3 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAbstractDepthOverride("sent")}
                    className="font-medium hover:underline cursor-pointer"
                    style={{ color: "var(--accent)" }}
                  >
                    Sentence-Trimmed Verbatim →
                  </button>
                  <button
                    type="button"
                    onClick={() => setAbstractDepthOverride("full")}
                    className="hover:underline cursor-pointer"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Full abstract
                  </button>
                </div>
              </div>
            ) : abstractDepth === "sent" ? (
              <div className={`${fontClass} ${SIZE_CLASSES[fontSize]} max-w-[68ch]`}>
                {renderSentenceTrimmedVerbatim(
                  paper.abstract,
                  activeAbstractKeep,
                  abstractSentencesUnfolded,
                  () => setAbstractSentencesUnfolded(true),
                  () => setAbstractSentencesUnfolded(false),
                  "abs"
                )}
              </div>
            ) : (
              <p className={`${fontClass} ${SIZE_CLASSES[fontSize]} max-w-[68ch]`}>
                <RichMathText
                  text={paper.abstract}
                  figures={paper.figures}
                  onPeekFigure={(fig) => setPeekFigure(fig)}
                  acronyms={paper.acronyms}
                  onPeekAcronym={(acr) => {
                    setPeekSymbols(null);
                    setPeekAcronym(acr);
                  }}
                  symbols={symbolEntries}
                  onPeekSymbols={handlePeekSymbols}
                />
              </p>
            )}
          </div>

          {/* Any figures not attached to a top-level section */}
          {orphanFigures.length > 0 && (
            <div className="space-y-3">
              {orphanFigures.map((fig) => renderFigureCard(fig, "inline"))}
            </div>
          )}

          {/* All Sections with Per-Section Sum | Sent | Para | Full + Compact Fold Pills + Q&A */}
          {paper.sections.map((sec: PaperSection) => {
            const secFigures = figuresBySection.get(sec.id) || [];
            const isCollapsed = Boolean(collapsedSections[sec.id]);
            const secDepth = getSectionDepth(sec.id);
            const aiSecDigest = paper.readingDigest?.sections?.[sec.id];
            const detSecDigest = detSections[sec.id];
            const secAnnotations = annotations.filter((a) => a.sectionId === sec.id);
            const sectionLabel = `§${sec.number} ${sec.title}`;
            const proseCount = sec.paragraphs.filter((p) => !p.text.startsWith("### ")).length;

            // Group consecutive folded paragraphs into compact clickable pills for Sent & Para modes!
            type RenderChunk =
              | { kind: "para"; para: PaperParagraph; wasFolded: boolean }
              | { kind: "folded-group"; paras: PaperParagraph[]; reasons: string[] };

            const verbatimChunks: RenderChunk[] = [];
            if (secDepth !== "summary") {
              // Para mode folds whole filler paragraphs (keeping remaining paragraphs 100% intact);
              // Sent mode keeps ALL paragraphs in flow and trims every paragraph down to its 1-2 sharpest verbatim sentences!
              const applyParaFolding = secDepth === "para";
              let pendingFolded: PaperParagraph[] = [];
              let pendingReasons: string[] = [];

              const flushFolded = () => {
                if (pendingFolded.length === 0) return;
                verbatimChunks.push({
                  kind: "folded-group",
                  paras: pendingFolded,
                  reasons: Array.from(new Set(pendingReasons)),
                });
                pendingFolded = [];
                pendingReasons = [];
              };

              for (const p of sec.paragraphs) {
                const foldReason = activeFoldedMap[p.id];
                const shouldFold =
                  applyParaFolding &&
                  Boolean(foldReason) &&
                  !p.isEquation &&
                  !p.text.startsWith("### ") &&
                  !unfoldedParaIds[p.id] &&
                  activeParagraphId !== p.id;

                if (shouldFold) {
                  pendingFolded.push(p);
                  pendingReasons.push(foldReason);
                } else {
                  flushFolded();
                  verbatimChunks.push({
                    kind: "para",
                    para: p,
                    wasFolded: Boolean(foldReason && applyParaFolding && unfoldedParaIds[p.id]),
                  });
                }
              }
              flushFolded();
            }

            return (
              <section
                key={sec.id}
                id={`sec-${sec.id}`}
                className="space-y-3.5 scroll-mt-28 pt-2"
              >
                <div
                  className="flex items-center justify-between gap-2 border-b pb-2"
                  style={{ borderColor: "var(--border)" }}
                >
                  <button
                    type="button"
                    onClick={() => toggleSectionCollapse(sec.id)}
                    className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer group flex-1"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
                    )}
                    <h2 className="text-sm sm:text-lg font-semibold tracking-tight group-hover:opacity-80 truncate">
                      <span style={{ color: "var(--accent)" }}>§{sec.number}</span> {sec.title}
                    </h2>
                    {secAnnotations.length > 0 && (
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold shrink-0"
                        style={{ backgroundColor: "var(--warm-soft)", color: "var(--warm)" }}
                      >
                        {secAnnotations.length}
                      </span>
                    )}
                  </button>

                  {/* Crisp Single-Line Per-Section Controls: compact Mode Dropdown + Q/Note */}
                  <div className="flex items-center gap-1 shrink-0 relative">
                    {!isCollapsed && (
                      <>
                        {/* Compact single-pill dropdown on mobile; inline 4-pill strip on sm+ */}
                        <div className="relative sm:hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenDepthMenuId((cur) => (cur === sec.id ? null : sec.id))
                            }
                            className="inline-flex items-center gap-0.5 rounded-lg border px-2 py-1 text-[10px] font-semibold cursor-pointer"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            {DEPTH_LABELS[secDepth]}
                            <ChevronDown className="h-2.5 w-2.5" />
                          </button>

                          {openDepthMenuId === sec.id && (
                            <>
                              <div
                                className="fixed inset-0 z-30"
                                onClick={() => setOpenDepthMenuId(null)}
                              />
                              <div
                                className="absolute right-0 mt-1 z-40 w-44 rounded-xl border p-1 shadow-lg space-y-0.5"
                                style={{
                                  backgroundColor: "var(--bg-elevated)",
                                  borderColor: "var(--border-strong)",
                                }}
                              >
                                {(
                                  [
                                    { id: "summary", label: "Summary", desc: "Plain-English bullets" },
                                    { id: "sent", label: "Sent Trim", desc: "1–2 verbatim sents/¶" },
                                    { id: "para", label: "Para Trim", desc: "Fold filler ¶" },
                                    { id: "full", label: "Full Paper", desc: "Untrimmed original" },
                                  ] as const
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => {
                                      setSectionDepth(sec.id, opt.id);
                                      setOpenDepthMenuId(null);
                                    }}
                                    className="w-full text-left rounded-lg px-2.5 py-1.5 text-xs cursor-pointer flex items-center justify-between gap-2"
                                    style={{
                                      backgroundColor:
                                        secDepth === opt.id ? "var(--accent-soft)" : "transparent",
                                      color:
                                        secDepth === opt.id ? "var(--accent-ink)" : "var(--ink)",
                                    }}
                                  >
                                    <div>
                                      <div className="font-semibold leading-tight">{opt.label}</div>
                                      <div className="text-[10px] opacity-70">{opt.desc}</div>
                                    </div>
                                    {secDepth === opt.id && <Check className="h-3 w-3 shrink-0" />}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>

                        <div
                          className="hidden sm:inline-flex rounded-lg border p-0.5"
                          style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                        >
                          {(
                            [
                              { id: "summary", label: "Sum" },
                              { id: "sent", label: "Sent" },
                              { id: "para", label: "Para" },
                              { id: "full", label: "Full" },
                            ] as const
                          ).map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => setSectionDepth(sec.id, d.id)}
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer"
                              style={{
                                backgroundColor:
                                  secDepth === d.id ? "var(--accent-soft)" : "transparent",
                                color: secDepth === d.id ? "var(--accent-ink)" : "var(--ink-soft)",
                              }}
                            >
                              {d.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        setAnnotationDraft({
                          kind: "question",
                          text: "",
                          sectionId: sec.id,
                          sectionLabel,
                        })
                      }
                      title={`Write a question or comment on ${sectionLabel}`}
                      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium cursor-pointer hover:opacity-85"
                      style={{
                        backgroundColor: "var(--bg)",
                        borderColor: "var(--border)",
                        color: "var(--ink-muted)",
                      }}
                    >
                      <MessageSquarePlus className="h-3 w-3" />
                      <span className="hidden sm:inline">Q/Note</span>
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <>
                    {/* Inline Banner for Saved Questions / Notes on this Section */}
                    {secAnnotations.length > 0 && (
                      <div
                        className="rounded-xl border px-3 py-2 space-y-1 max-w-[68ch]"
                        style={{
                          backgroundColor: "var(--warm-soft)",
                          borderColor: "var(--warm)",
                        }}
                      >
                        {secAnnotations.slice(0, 2).map((ann) => (
                          <div
                            key={ann.id}
                            className="flex items-start justify-between gap-2 text-xs"
                          >
                            <span style={{ color: "var(--ink)" }}>
                              <strong style={{ color: "var(--warm)" }}>
                                {ann.kind === "question" ? "Q:" : "Note:"}
                              </strong>{" "}
                              {ann.text}
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowNotesDrawer(true)}
                              className="text-[10px] underline shrink-0 cursor-pointer"
                              style={{ color: "var(--warm)" }}
                            >
                              Manage
                            </button>
                          </div>
                        ))}
                        {secAnnotations.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setShowNotesDrawer(true)}
                            className="text-[10px] font-medium underline cursor-pointer"
                            style={{ color: "var(--warm)" }}
                          >
                            View all {secAnnotations.length} notes in this section…
                          </button>
                        )}
                      </div>
                    )}

                    {/* MODE: SUMMARY (Plain-English bullets + Key Takeaway + Related Work Clusters!) */}
                    {secDepth === "summary" && (
                      <div className="space-y-3.5 max-w-[68ch]">
                        <div
                          className="rounded-xl border p-4 space-y-3"
                          style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: aiSecDigest?.summaryBullets?.length
                                  ? "var(--ai-soft)"
                                  : "var(--bg-subtle)",
                                color: aiSecDigest?.summaryBullets?.length
                                  ? "var(--ai)"
                                  : "var(--ink-muted)",
                              }}
                            >
                              {aiSecDigest?.summaryBullets?.length
                                ? "AI Summary"
                                : "Auto-Summary"}
                            </span>
                            <div className="flex items-center gap-2.5 text-[11px]">
                              <button
                                type="button"
                                onClick={() => setSectionDepth(sec.id, "sent")}
                                className="font-medium hover:underline cursor-pointer"
                                style={{ color: "var(--accent)" }}
                              >
                                Sent Trim →
                              </button>
                              <button
                                type="button"
                                onClick={() => setSectionDepth(sec.id, "para")}
                                className="hover:underline cursor-pointer"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                Para Trim
                              </button>
                              <button
                                type="button"
                                onClick={() => setSectionDepth(sec.id, "full")}
                                className="hover:underline cursor-pointer"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                Full ({proseCount}¶)
                              </button>
                            </div>
                          </div>

                          <ul className="list-disc pl-5 space-y-2 text-sm leading-relaxed">
                            {(aiSecDigest?.summaryBullets?.length
                              ? aiSecDigest.summaryBullets
                              : detSecDigest.summaryBullets
                            ).map((b, i) => (
                              <li key={`sum-${sec.id}-${i}`}>
                                <RichMathText
                                  text={b}
                                  markdown
                                  figures={paper.figures}
                                  onPeekFigure={(fig) => setPeekFigure(fig)}
                                  acronyms={paper.acronyms}
                                  onPeekAcronym={(acr) => {
                                    setPeekSymbols(null);
                                    setPeekAcronym(acr);
                                  }}
                                  symbols={symbolEntries}
                                  onPeekSymbols={handlePeekSymbols}
                                />
                              </li>
                            ))}
                          </ul>

                          {(aiSecDigest?.keyTakeaway || detSecDigest.keyTakeaway) && (
                            <div
                              className="rounded-lg px-3 py-2 text-xs leading-relaxed"
                              style={{
                                backgroundColor: "var(--accent-soft)",
                                color: "var(--accent-ink)",
                              }}
                            >
                              <strong>Key takeaway: </strong>
                              <RichMathText
                                text={aiSecDigest?.keyTakeaway || detSecDigest.keyTakeaway}
                                figures={paper.figures}
                                onPeekFigure={(fig) => setPeekFigure(fig)}
                                symbols={symbolEntries}
                                onPeekSymbols={handlePeekSymbols}
                              />
                            </div>
                          )}

                          {secFigures.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {secFigures.map((fig) => (
                                <button
                                  key={`sum-fig-${fig.id}`}
                                  type="button"
                                  onClick={() => setPeekFigure(fig)}
                                  className="rounded-md border px-2 py-0.5 text-[10px] font-medium cursor-pointer hover:opacity-85"
                                  style={{
                                    backgroundColor: "var(--bg-elevated)",
                                    borderColor: "var(--border)",
                                    color: "var(--warm)",
                                  }}
                                >
                                  Peek {fig.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Bonus Related Work Cluster View inside §2 Related Work when AI Lineage exists! */}
                        {sec.isRelatedWork &&
                          paper.aiAnalysis?.relatedWorkGroups &&
                          paper.aiAnalysis.relatedWorkGroups.length > 0 && (
                            <div className="space-y-2">
                              <span
                                className="text-[11px] font-semibold uppercase tracking-wide"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                Prior Work Grouped by Thread
                              </span>
                              <div className="grid grid-cols-1 gap-2">
                                {paper.aiAnalysis.relatedWorkGroups.map((grp, gi) => (
                                  <div
                                    key={`rw-grp-${gi}`}
                                    className="rounded-xl border p-3 space-y-1.5"
                                    style={{
                                      backgroundColor: "var(--bg)",
                                      borderColor: "var(--border)",
                                    }}
                                  >
                                    <div className="text-xs font-semibold" style={{ color: "var(--accent-ink)" }}>
                                      {grp.groupName}
                                    </div>
                                    <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                                      {grp.summary}
                                    </p>
                                    <div className="space-y-1 pt-1">
                                      {grp.entries.map((entry, ei) => (
                                        <div
                                          key={`rw-e-${gi}-${ei}`}
                                          className="text-xs leading-snug pl-2.5 border-l-2"
                                          style={{ borderColor: "var(--border-strong)" }}
                                        >
                                          {entry.refKey ? (
                                            <button
                                              type="button"
                                              onClick={() => onSelectCitation(entry.refKey)}
                                              className="font-semibold hover:underline cursor-pointer mr-1"
                                              style={{ color: "var(--accent)" }}
                                            >
                                              {entry.refLabel}
                                            </button>
                                          ) : (
                                            <span className="font-semibold mr-1">{entry.refLabel}</span>
                                          )}
                                          <span>{entry.methodSummary}</span>
                                          {entry.limitationCited && (
                                            <span style={{ color: "var(--warm)" }}>
                                              {" "}— Gap: {entry.limitationCited}
                                            </span>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                      </div>
                    )}

                    {/* MODES: SENTENCE TRIM | PARA TRIM | FULL (100% Verbatim Delete-Only with Compact Fold Pills!) */}
                    {secDepth !== "summary" && (
                      <>
                        <div className="space-y-3 max-w-[68ch]">
                          {verbatimChunks.map((chunk, chunkIdx) => {
                            if (chunk.kind === "folded-group") {
                              const reasonSummary = chunk.reasons.slice(0, 2).join(", ");
                              return (
                                <button
                                  key={`fold-${sec.id}-${chunkIdx}`}
                                  type="button"
                                  onClick={() => {
                                    const patch: Record<string, boolean> = {};
                                    chunk.paras.forEach((fp) => {
                                      patch[fp.id] = true;
                                    });
                                    setUnfoldedParaIds((prev) => ({ ...prev, ...patch }));
                                  }}
                                  className="w-full text-left rounded-xl border border-dashed px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer hover:opacity-90 transition-opacity"
                                  style={{
                                    backgroundColor: "var(--bg)",
                                    borderColor: "var(--border-strong)",
                                    color: "var(--ink-muted)",
                                  }}
                                >
                                  <span className="truncate">
                                    <span className="font-mono-code font-semibold mr-1.5">···</span>
                                    {chunk.paras.length} folded paragraph
                                    {chunk.paras.length > 1 ? "s" : ""}
                                    {reasonSummary ? ` (${reasonSummary})` : ""}
                                  </span>
                                  <span
                                    className="text-[11px] font-medium shrink-0"
                                    style={{ color: "var(--accent)" }}
                                  >
                                    Tap to reveal
                                  </span>
                                </button>
                              );
                            }

                            const p = chunk.para;
                            if (p.text.startsWith("### ")) {
                              return (
                                <h3
                                  key={p.id}
                                  id={`para-${p.id}`}
                                  className="text-sm sm:text-base font-semibold pt-2"
                                  style={{ color: "var(--ink)" }}
                                >
                                  {p.text.slice(4)}
                                </h3>
                              );
                            }

                            const isProofPulse = activeParagraphId === p.id;
                            const isUserHighlighted = highlightedIds.has(p.id);
                            const isSelected = selectedParagraphId === p.id;
                            const paraSourceKey = `${paper.id}:para:${p.id}`;
                            const existingParaPin = findExistingPin(paraSourceKey, undefined, p.id);
                            const isPinned = Boolean(existingParaPin);
                            const paraAnns = annotations.filter((a) => a.paragraphId === p.id);
                            const plainClean = p.text
                              .replace(/\[\[CITE:[^:]+:([^\]]+)\]\]/g, "[$1]")
                              .replace(/\[\[MATH:([\s\S]*?)\]\]/g, "$$$1$");

                            const useSentenceTrim = secDepth === "sent" && !p.isEquation;

                            return (
                              <div
                                key={p.id}
                                id={`para-${p.id}`}
                                onClick={(e) => {
                                  if ((e.target as HTMLElement).closest("button, a")) return;
                                  setSelectedParagraphId((cur) => (cur === p.id ? null : p.id));
                                }}
                                className={`group relative rounded-xl px-2.5 py-2 -mx-2.5 transition-colors scroll-mt-28 cursor-pointer ${
                                  isProofPulse ? "proof-pulse" : ""
                                }`}
                                style={{
                                  ...(p.isEquation
                                    ? {
                                        backgroundColor: "var(--bg)",
                                        borderLeft: "2px solid var(--border-strong)",
                                      }
                                    : isUserHighlighted
                                    ? {
                                        backgroundColor: "var(--bg-highlight)",
                                        borderLeft: "2px solid var(--warn)",
                                      }
                                    : chunk.wasFolded
                                    ? {
                                        backgroundColor: "var(--bg)",
                                        borderLeft: "2px dashed var(--border-strong)",
                                      }
                                    : isSelected
                                    ? { backgroundColor: "var(--bg)" }
                                    : {}),
                                }}
                              >
                                {chunk.wasFolded && (
                                  <div className="mb-1 flex items-center justify-between text-[10px]">
                                    <span style={{ color: "var(--ink-soft)" }}>
                                      Unfolded ({activeFoldedMap[p.id]})
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setUnfoldedParaIds((prev) => ({ ...prev, [p.id]: false }));
                                      }}
                                      className="underline cursor-pointer"
                                      style={{ color: "var(--accent)" }}
                                    >
                                      Re-fold
                                    </button>
                                  </div>
                                )}

                                <div
                                  className={
                                    p.isEquation
                                      ? "text-sm sm:text-base overflow-x-auto py-1"
                                      : `${fontClass} ${SIZE_CLASSES[fontSize]}`
                                  }
                                >
                                  {useSentenceTrim
                                    ? renderSentenceTrimmedVerbatim(
                                        p.text,
                                        activeKeepSentencesMap[p.id],
                                        Boolean(unfoldedSentenceParaIds[p.id]),
                                        () =>
                                          setUnfoldedSentenceParaIds((prev) => ({
                                            ...prev,
                                            [p.id]: true,
                                          })),
                                        () =>
                                          setUnfoldedSentenceParaIds((prev) => ({
                                            ...prev,
                                            [p.id]: false,
                                          })),
                                        p.id
                                      )
                                    : renderParagraphTokens(p)}
                                </div>

                                {/* Subtle indicator strip if paragraph has saved notes/pin */}
                                {!isSelected && (isPinned || paraAnns.length > 0) && (
                                  <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                                    {isPinned && (
                                      <span
                                        className="rounded px-1.5 py-0.5 font-medium"
                                        style={{
                                          backgroundColor: "var(--accent-soft)",
                                          color: "var(--accent-ink)",
                                        }}
                                      >
                                        Pinned
                                      </span>
                                    )}
                                    {paraAnns.map((ann) => (
                                      <span
                                        key={ann.id}
                                        className="rounded px-1.5 py-0.5 font-medium truncate max-w-[260px]"
                                        style={{
                                          backgroundColor: "var(--warm-soft)",
                                          color: "var(--warm)",
                                        }}
                                      >
                                        {ann.kind === "question" ? "Q: " : "Note: "}
                                        {ann.text}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {/* Clean Tap-to-Reveal (or Hover on Desktop) Paragraph Action Bar */}
                                <div
                                  className={`mt-2 flex-wrap items-center gap-1.5 transition-opacity ${
                                    isSelected
                                      ? "flex opacity-100"
                                      : "hidden sm:flex sm:opacity-0 sm:group-hover:opacity-100 focus-within:flex focus-within:opacity-100"
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleParagraphHighlight(p.id)}
                                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                                    style={{
                                      backgroundColor: isUserHighlighted
                                        ? "var(--warn)"
                                        : "var(--bg-subtle)",
                                      color: isUserHighlighted ? "#ffffff" : "var(--ink-muted)",
                                    }}
                                  >
                                    <Highlighter className="h-3 w-3" />
                                    {isUserHighlighted ? "Highlighted" : "Highlight"}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAnnotationDraft({
                                        kind: "question",
                                        text: "",
                                        sectionId: sec.id,
                                        sectionLabel,
                                        paragraphId: p.id,
                                        excerpt: plainClean.slice(0, 220),
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                                    style={{
                                      backgroundColor: "var(--warm-soft)",
                                      color: "var(--warm)",
                                    }}
                                  >
                                    <MessageSquarePlus className="h-3 w-3" />
                                    Question / Note
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      onTogglePinItem(
                                        {
                                          sourceKey: paraSourceKey,
                                          kind: p.isEquation ? "equation" : "excerpt",
                                          title: p.isEquation
                                            ? `Equation (${sectionLabel})`
                                            : sectionLabel,
                                          content: p.text.replace(/\[\[CITE:[^:]+:([^\]]+)\]\]/g, "[$1]"),
                                          sectionId: sec.id,
                                          paragraphId: p.id,
                                          sectionLabel,
                                        },
                                        existingParaPin?.id
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                                    style={{
                                      backgroundColor: isPinned
                                        ? "var(--accent)"
                                        : "var(--bg-subtle)",
                                      color: isPinned ? "#ffffff" : "var(--ink-muted)",
                                    }}
                                  >
                                    {isPinned ? (
                                      <Check className="h-3 w-3" />
                                    ) : (
                                      <Pin className="h-3 w-3" />
                                    )}
                                    {isPinned ? "Pinned" : "Pin"}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      onToggleCompareItem({
                                        key: paraSourceKey,
                                        paperId: paper.id,
                                        paperTitle: paper.title,
                                        kind: p.isEquation ? "equation" : "excerpt",
                                        title: p.isEquation
                                          ? `Equation (${sectionLabel})`
                                          : sectionLabel,
                                        content: p.text.replace(/\[\[CITE:[^:]+:([^\]]+)\]\]/g, "[$1]"),
                                        sectionId: sec.id,
                                        paragraphId: p.id,
                                        sectionLabel,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                                    style={{
                                      backgroundColor: compareBasketKeys.has(paraSourceKey)
                                        ? "var(--ai)"
                                        : "var(--bg-subtle)",
                                      color: compareBasketKeys.has(paraSourceKey)
                                        ? "#ffffff"
                                        : "var(--ink-muted)",
                                    }}
                                  >
                                    {compareBasketKeys.has(paraSourceKey) ? (
                                      <Check className="h-3 w-3" />
                                    ) : (
                                      <Sparkles className="h-3 w-3" />
                                    )}
                                    {compareBasketKeys.has(paraSourceKey)
                                      ? "In Compare"
                                      : "+ Compare"}
                                  </button>

                                  {hasAiKey && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onExplainItem({
                                          kind: p.isEquation ? "equation" : "excerpt",
                                          title: p.isEquation
                                            ? `Equation (${sectionLabel})`
                                            : sectionLabel,
                                          sectionLabel,
                                          excerpt: p.text.replace(/\[\[CITE:[^:]+:([^\]]+)\]\]/g, "[$1]"),
                                          sectionId: sec.id,
                                          paragraphId: p.id,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                                      style={{
                                        backgroundColor: "var(--ai-soft)",
                                        color: "var(--ai)",
                                      }}
                                    >
                                      <Sparkles className="h-3 w-3" />
                                      Explain
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Inline Figures & Tables belonging to this section */}
                        {secFigures.length > 0 && (
                          <div className="space-y-3 pt-1">
                            {secFigures.map((fig) => renderFigureCard(fig, "inline"))}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </article>
      )}

      {/* Floating Variable & Acronym Cheat Sheet Modal (1-tap from frozen Quick-Bar, zero scroll lost!) */}
      {showCheatSheetModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.45)" }}
            onClick={() => setShowCheatSheetModal(false)}
          >
            <div
              className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border p-4 sm:p-5 space-y-3 shadow-xl max-h-[84vh] flex flex-col"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className="text-sm sm:text-base font-semibold">
                    Variable & Acronym Cheat Sheet
                  </h3>
                  <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    Your reading spot stays untouched — tap any dotted-underlined variable in the paper too.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCheatSheetModal(false)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                  aria-label="Close cheat sheet"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  autoFocus
                  type="text"
                  value={cheatSheetQuery}
                  onChange={(e) => setCheatSheetQuery(e.target.value)}
                  placeholder="Filter variables, symbols, or acronyms…"
                  className="flex-1 rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--border)",
                    color: "var(--ink)",
                  }}
                />
                {hasAiKey && symbolEntries.length === 0 && (
                  <button
                    type="button"
                    disabled={generatingDigest}
                    onClick={onGenerateDigest}
                    className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50 shrink-0"
                    style={{ backgroundColor: "var(--ai)" }}
                  >
                    {generatingDigest ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {generatingDigest ? "Building…" : "Generate AI Guide"}
                  </button>
                )}
              </div>

              {generatingDigest && (
                <div
                  className="rounded-xl border px-3 py-2 text-xs flex items-center gap-2 shrink-0"
                  style={{
                    backgroundColor: "var(--ai-soft)",
                    borderColor: "var(--ai)",
                    color: "var(--ai)",
                  }}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>
                    Building AI Guide: math variables, section summaries, and delete-only trims (~8–15s)…
                  </span>
                </div>
              )}

              {digestError && (
                <div
                  className="rounded-xl border px-3 py-2 text-xs shrink-0"
                  style={{
                    backgroundColor: "var(--warn-soft)",
                    borderColor: "var(--warn)",
                    color: "var(--warn)",
                  }}
                >
                  {digestError}
                </div>
              )}

              <div className="overflow-y-auto space-y-4 pr-1 flex-1">
                {symbolEntries.length > 0 ? (
                  <div className="space-y-2">
                    <span
                      className="text-[10px] font-semibold uppercase tracking-wide"
                      style={{ color: "var(--ai)" }}
                    >
                      Math Variables & Notation ({symbolEntries.length})
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {symbolEntries
                        .filter((s) => {
                          const q = cheatSheetQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            s.symbol.toLowerCase().includes(q) ||
                            s.meaning.toLowerCase().includes(q)
                          );
                        })
                        .map((s, idx) => (
                          <div
                            key={`cs-sym-${idx}`}
                            className="rounded-xl border p-2.5 text-xs flex items-baseline gap-2.5"
                            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                          >
                            <span
                              className="font-semibold px-1.5 py-0.5 rounded shrink-0"
                              style={{ backgroundColor: "var(--ai-soft)", color: "var(--ai)" }}
                            >
                              <RichMathText text={formatSymbolForRichMath(s.symbol)} />
                            </span>
                            <span className="leading-relaxed" style={{ color: "var(--ink)" }}>
                              <RichMathText text={s.meaning} />
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                ) : (
                  <div
                    className="rounded-xl border border-dashed p-3 text-xs leading-relaxed"
                    style={{ borderColor: "var(--border-strong)", color: "var(--ink-muted)" }}
                  >
                    No AI math variable cheat sheet generated for this paper yet.{" "}
                    {hasAiKey
                      ? "Click Generate AI Guide above (1 cached call builds your Variable Cheat Sheet, AI Summaries, and smart Delete-Only Trims)."
                      : "Add a free Gemini key in Settings to extract math variables automatically."}
                  </div>
                )}

                {paper.acronyms.length > 0 && (
                  <div className="space-y-2">
                    <span
                      className="text-[10px] font-semibold uppercase tracking-wide"
                      style={{ color: "var(--ink-soft)" }}
                    >
                      Paper Acronyms ({paper.acronyms.length} · Zero-Key)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {paper.acronyms
                        .filter((a) => {
                          const q = cheatSheetQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            a.term.toLowerCase().includes(q) ||
                            a.expansion.toLowerCase().includes(q)
                          );
                        })
                        .map((a) => (
                          <div
                            key={`cs-acr-${a.term}`}
                            className="rounded-xl border p-2.5 text-xs flex items-baseline gap-2"
                            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                          >
                            <span
                              className="font-mono-code font-semibold px-1.5 py-0.5 rounded shrink-0"
                              style={{ backgroundColor: "var(--bg-subtle)" }}
                            >
                              {a.term}
                            </span>
                            <span style={{ color: "var(--ink-muted)" }}>{a.expansion}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Inline Variable / Symbol Peek Card (tap any variable in prose or equations!) */}
      {peekSymbols &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92vw]">
            <div
              className="rounded-2xl border px-4 py-3 shadow-xl space-y-2"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--ai)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[10px] font-semibold uppercase tracking-wide"
                  style={{ color: "var(--ai)" }}
                >
                  Variable Cheat Sheet · Inline Peek
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPeekSymbols(null);
                      setShowCheatSheetModal(true);
                    }}
                    className="text-[10px] font-medium underline cursor-pointer"
                    style={{ color: "var(--accent)" }}
                  >
                    Open Full Cheat Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => setPeekSymbols(null)}
                    className="p-1 rounded-lg cursor-pointer"
                    style={{ backgroundColor: "var(--bg-subtle)" }}
                    aria-label="Close variable explanation"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {peekSymbols.matches.map((s, idx) => (
                  <div key={`ps-${idx}`} className="text-xs leading-relaxed flex items-baseline gap-2">
                    <span
                      className="font-semibold px-1.5 py-0.5 rounded shrink-0"
                      style={{ backgroundColor: "var(--ai-soft)", color: "var(--ai)" }}
                    >
                      <RichMathText text={formatSymbolForRichMath(s.symbol)} />
                    </span>
                    <span style={{ color: "var(--ink)" }}>
                      <RichMathText text={s.meaning} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Inline Acronym Peek Toast (no scroll lost!) */}
      {peekAcronym &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92vw]">
            <div
              className="rounded-2xl border px-4 py-3 shadow-xl flex items-start justify-between gap-3"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--accent)" }}
            >
              <div className="text-xs leading-relaxed">
                <span
                  className="font-mono-code font-semibold px-1.5 py-0.5 rounded mr-1.5"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                >
                  {peekAcronym.term}
                </span>
                <span>{peekAcronym.expansion}</span>
              </div>
              <button
                type="button"
                onClick={() => setPeekAcronym(null)}
                className="p-1 rounded-lg cursor-pointer shrink-0"
                style={{ backgroundColor: "var(--bg-subtle)" }}
                aria-label="Close acronym definition"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Inline Figure / Table Peek Modal (inspect Fig. N / Table N right where you are!) */}
      {peekFigure &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.45)" }}
            onClick={() => setPeekFigure(null)}
          >
            <div
              className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border p-4 sm:p-5 space-y-3 shadow-xl max-h-[86vh] overflow-y-auto"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--warm)" }}>
                  Inline Peek · {peekFigure.label} (your reading spot stays untouched)
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {paper.figures.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const idx = paper.figures.findIndex((f) => f.id === peekFigure.id);
                        setActiveFigureIdx(idx >= 0 ? idx : 0);
                        setFiguresViewStyle("single");
                        setPeekFigure(null);
                        setShowFiguresDrawer(true);
                      }}
                      className="text-[11px] font-medium underline cursor-pointer"
                      style={{ color: "var(--accent)" }}
                    >
                      Browse all ({paper.figures.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPeekFigure(null)}
                    className="p-1.5 rounded-lg cursor-pointer"
                    style={{ backgroundColor: "var(--bg-subtle)" }}
                    aria-label="Close figure peek"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {renderFigureCard(peekFigure, "peek")}
            </div>
          </div>,
          document.body
        )}

      {/* Question / Comment Composer Modal */}
      {annotationDraft &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.45)" }}
            onClick={() => setAnnotationDraft(null)}
          >
            <div
              className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border p-5 space-y-3 shadow-xl"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">Save Question or Comment</h3>
                  <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    Anchored to {annotationDraft.sectionLabel} — saved for later discussion.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAnnotationDraft(null)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                  aria-label="Close note composer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                className="inline-flex rounded-xl border p-0.5"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                {(
                  [
                    { id: "question", label: "❓ Question to Discuss" },
                    { id: "comment", label: "💬 Margin Comment" },
                  ] as const
                ).map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setAnnotationDraft({ ...annotationDraft, kind: k.id })}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer"
                    style={{
                      backgroundColor:
                        annotationDraft.kind === k.id ? "var(--warm-soft)" : "transparent",
                      color: annotationDraft.kind === k.id ? "var(--warm)" : "var(--ink-muted)",
                    }}
                  >
                    {k.label}
                  </button>
                ))}
              </div>

              {annotationDraft.excerpt && (
                <div
                  className="rounded-xl border p-2.5 text-[11px] italic line-clamp-2"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--border)",
                    color: "var(--ink-muted)",
                  }}
                >
                  “{annotationDraft.excerpt}…”
                </div>
              )}

              <textarea
                autoFocus
                rows={4}
                value={annotationDraft.text}
                onChange={(e) => setAnnotationDraft({ ...annotationDraft, text: e.target.value })}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    handleSaveAnnotation();
                  } else if (e.key === "Escape") {
                    setAnnotationDraft(null);
                  }
                }}
                placeholder={
                  annotationDraft.kind === "question"
                    ? "e.g., Does this break when fog degrades both teacher and student features simultaneously?"
                    : "e.g., Useful baseline idea for our Waymo rain/construction eval…"
                }
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed outline-none resize-y"
                style={{
                  backgroundColor: "var(--bg)",
                  borderColor: "var(--accent)",
                  color: "var(--ink)",
                }}
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={!annotationDraft.text.trim()}
                  onClick={handleSaveAnnotation}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-45"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Check className="h-3.5 w-3.5" />
                  Save to Paper
                </button>
                <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
                  Ctrl+Enter to save
                </span>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
