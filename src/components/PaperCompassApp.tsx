"use client";

import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Check,
  Compass,
  ExternalLink,
  FileText,
  FolderPlus,
  GitCompareArrows,
  Grid2x2,
  Library,
  Loader2,
  Moon,
  Pin,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Sunrise,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildDeterministicComparisons } from "@/lib/comparisons";
import { prepareImageForGemini } from "@/lib/rasterize";
import type {
  AIHistoryEntry,
  AIHistorySourceRef,
  AppDatabase,
  AppSettings,
  CitationRef,
  CompareBasketItem,
  PaperAnnotation,
  PaperRecord,
  ReadingListItem,
  SuggestedComparison,
} from "@/lib/types";
import { AICompareDrawer } from "./AICompareDrawer";
import { ComparePinboard } from "./ComparePinboard";
import {
  PaperReader,
  type ExplainTargetPayload,
  type PinDraftPayload,
  type ReaderJumpTarget,
} from "./PaperReader";
import { RelatedWorkPanel } from "./RelatedWorkPanel";
import { RichMathText } from "./RichMathText";
import {
  SettingsModal,
  type ReadingFont,
  type ReadingSize,
  type ReadingTheme,
} from "./SettingsModal";
import { TopicMatrix } from "./TopicMatrix";

interface PaperCompassAppProps {
  initialDb: AppDatabase;
  initialSettings: AppSettings;
  userEmail?: string;
}

type ActiveTab = "read" | "related" | "pinboard" | "matrix" | "library";

const QUICK_STARTER_ARXIV = [
  { id: "2309.04573", label: "Mask2Anomaly (Road Anomaly)" },
  { id: "2203.13591", label: "CoTTA (Continual TTA · ACDC)" },
];

export function PaperCompassApp({
  initialDb,
  initialSettings,
  userEmail,
}: PaperCompassAppProps) {
  const [db, setDb] = useState<AppDatabase>(initialDb);
  const [settings, setSettings] = useState<AppSettings>(initialSettings);

  const [activeTopicId, setActiveTopicId] = useState<string>(initialDb.topics[0]?.id || "");
  const [activePaperId, setActivePaperId] = useState<string | null>(
    initialDb.papers[0]?.id || null
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>("read");
  const [hydrated, setHydrated] = useState(false);
  const lastSeenTopicTsRef = useRef<number>(0);
  const dbRef = useRef<AppDatabase>(initialDb);
  dbRef.current = db;
  const activeTopicIdRef = useRef<string>(activeTopicId);
  activeTopicIdRef.current = activeTopicId;
  const [activeParagraphId, setActiveParagraphId] = useState<string | null>(null);
  const [jumpTarget, setJumpTarget] = useState<ReaderJumpTarget | null>(null);

  // Reading comfort preferences (persisted in localStorage)
  const [theme, setTheme] = useState<ReadingTheme>("paper");
  const [font, setFont] = useState<ReadingFont>("serif");
  const [fontSize, setFontSize] = useState<ReadingSize>("md");
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Ingest / Topic creation state
  const [arxivInput, setArxivInput] = useState("");
  const [ingesting, setIngesting] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null);
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [newTopicName, setNewTopicName] = useState("");

  // AI analyze & progressive reading guide state
  const [analyzingPaperIds, setAnalyzingPaperIds] = useState<string[]>([]);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [generatingDigestPaperIds, setGeneratingDigestPaperIds] = useState<string[]>([]);
  const [digestError, setDigestError] = useState<string | null>(null);

  // Remember exact reading scroll position per paper when bouncing to Compare Pinboard / Matrix
  const scrollByPaperRef = useRef<Record<string, number>>({});
  const skipNextScrollRestoreRef = useRef(false);

  // Citation popover / bottom sheet
  const [selectedCitationKey, setSelectedCitationKey] = useState<string | null>(null);
  const [lookingUpCitation, setLookingUpCitation] = useState(false);
  const [citationLookupMsg, setCitationLookupMsg] = useState<string | null>(null);

  // Paragraph / Figure explain drawer
  const [explainState, setExplainState] = useState<{
    sectionLabel: string;
    excerpt: string;
    imageUrl?: string;
    loading: boolean;
    answer?: string;
    modelUsed?: string;
    error?: string;
  } | null>(null);

  // Multimodal AI Compare Basket
  const [compareBasket, setCompareBasket] = useState<CompareBasketItem[]>([]);

  // Left sidebar toggle: Library vs Reading List
  const [sidebarView, setSidebarView] = useState<"library" | "reading-list">("library");
  const [readingListInput, setReadingListInput] = useState("");
  const [addingReadingItem, setAddingReadingItem] = useState(false);
  const [checkingArxivId, setCheckingArxivId] = useState<string | null>(null);
  const [openingReadingId, setOpeningReadingId] = useState<string | null>(null);

  // Collapsible workspace layout controls (calm focus mode + compact Add Paper drawer + mobile Library drawer)
  const [showAddPaperBar, setShowAddPaperBar] = useState(false);
  const [showLeftRailDesktop, setShowLeftRailDesktop] = useState(true);
  const [showGuideDesktop, setShowGuideDesktop] = useState(true);
  const [mobileLibraryOpen, setMobileLibraryOpen] = useState(false);

  // Per-tab screen scale (55%–100%, remembered per tab in localStorage!)
  // Two-finger pinch-out on prose tabs defaults to OFF (prevents accidental shrinking on phone; opt-in via Scale menu).
  const [tabZooms, setTabZooms] = useState<Record<string, number>>({});
  const [pinchOutEnabled, setPinchOutEnabled] = useState<boolean>(false);
  const pinchOutEnabledRef = useRef<boolean>(false);
  pinchOutEnabledRef.current = pinchOutEnabled;
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const mainZoomRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState<number>(52);

  useEffect(() => {
    const hdr = headerRef.current;
    if (!hdr) return;
    const sync = () => setHeaderHeight(Math.round(hdr.getBoundingClientRect().height) || 52);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(hdr);
    return () => ro.disconnect();
  }, []);

  const zoomTabKey = activeTab === "library" ? "read" : activeTab;
  const activeTabZoom = tabZooms[zoomTabKey] ?? 1;
  const activeTabZoomRef = useRef<number>(1);
  activeTabZoomRef.current = activeTabZoom;
  const zoomTabKeyRef = useRef<string>(zoomTabKey);
  zoomTabKeyRef.current = zoomTabKey;

  const activeTabLabel =
    zoomTabKey === "read"
      ? "Read"
      : zoomTabKey === "related"
      ? "Guide"
      : zoomTabKey === "pinboard"
      ? "Board"
      : "Matrix";

  const setZoomForTab = (key: string, nextScale: number) => {
    const clamped = Number(Math.max(0.55, Math.min(1, nextScale)).toFixed(2));
    setTabZooms((prev) => {
      const updated = { ...prev, [key]: clamped };
      try {
        localStorage.setItem("pc-tab-zooms-v2", JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  };

  const resetAllZooms = () => {
    setTabZooms({});
    try {
      localStorage.removeItem("pc-tab-zooms");
      localStorage.removeItem("pc-tab-zooms-v2");
      localStorage.removeItem("pc-canvas-zoom");
    } catch {
      // ignore
    }
  };

  // Hydrate theme/font AND URL-synced navigation state (topic, paper, tab, scroll) cleanly
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("pc-theme") as ReadingTheme | null;
      const savedFont = localStorage.getItem("pc-font") as ReadingFont | null;
      const savedSize = localStorage.getItem("pc-size") as ReadingSize | null;
      if (savedTheme && ["paper", "sepia", "slate"].includes(savedTheme)) setTheme(savedTheme);
      if (savedFont && ["serif", "sans"].includes(savedFont)) setFont(savedFont);
      if (savedSize && ["sm", "md", "lg"].includes(savedSize)) setFontSize(savedSize);

      const savedPinchPref = localStorage.getItem("pc-pinch-out-v2");
      if (savedPinchPref === "on") setPinchOutEnabled(true);

      const savedZooms = localStorage.getItem("pc-tab-zooms-v2");
      if (savedZooms) {
        const parsed = JSON.parse(savedZooms) as Record<string, number>;
        if (parsed && typeof parsed === "object") {
          const clean: Record<string, number> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === "number" && Number.isFinite(v) && v >= 0.55 && v <= 1) {
              clean[k] = v;
            }
          }
          setTabZooms(clean);
        }
      }

      const params = new URLSearchParams(window.location.search);
      const urlTopic = params.get("topic");
      const urlPaper = params.get("paper");
      const urlTab = params.get("tab") as ActiveTab | null;

      const rawSavedTopic = localStorage.getItem("pc-active-topic-sync");
      let savedTopic: string | null = null;
      if (rawSavedTopic) {
        try {
          const parsedTopic = JSON.parse(rawSavedTopic) as { topicId?: string; ts?: number };
          if (typeof parsedTopic?.topicId === "string") savedTopic = parsedTopic.topicId;
          if (typeof parsedTopic?.ts === "number" && Number.isFinite(parsedTopic.ts)) {
            lastSeenTopicTsRef.current = parsedTopic.ts;
          }
        } catch {
          // ignore malformed storage
        }
      }

      const resolvedTopic =
        urlTopic && initialDb.topics.some((t) => t.id === urlTopic)
          ? urlTopic
          : savedTopic && initialDb.topics.some((t) => t.id === savedTopic)
          ? savedTopic
          : initialDb.topics[0]?.id || "";

      if (resolvedTopic) {
        setActiveTopicId(resolvedTopic);
      }
      if (urlPaper && initialDb.papers.some((p) => p.id === urlPaper)) {
        setActivePaperId(urlPaper);
      } else if (resolvedTopic) {
        const firstInTopic = initialDb.papers.find((p) => p.topicId === resolvedTopic);
        setActivePaperId(firstInTopic?.id || null);
      }
      if (urlTab && ["read", "related", "pinboard", "matrix", "library"].includes(urlTab)) {
        setActiveTab(urlTab);
      }

      const savedScrolls = sessionStorage.getItem("pc-scrolls");
      if (savedScrolls) {
        const parsed = JSON.parse(savedScrolls) as Record<string, number>;
        if (parsed && typeof parsed === "object") {
          scrollByPaperRef.current = parsed;
        }
      }
    } catch {
      // ignore storage errors
    } finally {
      setHydrated(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectTopic = (nextTopicId: string, broadcast = true) => {
    if (!nextTopicId) return;
    setActiveTopicId(nextTopicId);
    setActivePaperId(null);
    setSelectedCitationKey(null);
    if (broadcast) {
      const ts = Math.max(Date.now(), lastSeenTopicTsRef.current + 1);
      lastSeenTopicTsRef.current = ts;
      try {
        localStorage.setItem(
          "pc-active-topic-sync",
          JSON.stringify({ topicId: nextTopicId, ts })
        );
      } catch {
        // ignore storage errors
      }
    }
  };

  // Keep URL query params updated whenever topic, paper, or tab changes so F5/refresh stays right where you are!
  useEffect(() => {
    if (!hydrated) return;
    try {
      const params = new URLSearchParams();
      if (activeTopicId) params.set("topic", activeTopicId);
      if (activePaperId) params.set("paper", activePaperId);
      if (activeTab && activeTab !== "read") params.set("tab", activeTab);
      const qs = params.toString();
      const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
      window.history.replaceState(null, "", nextUrl);
    } catch {
      // ignore history errors
    }
  }, [hydrated, activeTopicId, activePaperId, activeTab]);

  // Lightweight cross-device / cross-tab auto-sync whenever the tab regains focus, wakes up on phone,
  // or another browser tab switches the active project!
  const lastSyncAtRef = useRef<number>(0);
  useEffect(() => {
    const syncState = async (force = false) => {
      if (!force && document.visibilityState === "hidden") return;
      const now = Date.now();
      if (!force && now - lastSyncAtRef.current < 2500) return;
      lastSyncAtRef.current = now;
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (data?.db) setDb(data.db);
        if (data?.settings) setSettings(data.settings);
      } catch {
        // ignore transient offline/sleep errors
      }
    };

    const syncActiveTopicFromStorage = () => {
      try {
        const raw = localStorage.getItem("pc-active-topic-sync");
        if (!raw) return;
        const parsed = JSON.parse(raw) as { topicId?: string; ts?: number };
        const storedTopic = parsed?.topicId;
        const storedTs = Number(parsed?.ts || 0);
        if (!storedTopic || !Number.isFinite(storedTs) || storedTs <= lastSeenTopicTsRef.current) {
          return;
        }
        lastSeenTopicTsRef.current = storedTs;
        if (storedTopic !== activeTopicIdRef.current) {
          setActiveTopicId(storedTopic);
          setActivePaperId(null);
          setSelectedCitationKey(null);
        }
        const topicKnown = dbRef.current.topics.some((t) => t.id === storedTopic);
        if (!topicKnown) {
          syncState(true);
        }
      } catch {
        // ignore storage errors
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === "pc-active-topic-sync") {
        syncActiveTopicFromStorage();
      }
    };
    const onFocus = () => {
      syncActiveTopicFromStorage();
      syncState();
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        syncActiveTopicFromStorage();
        syncState();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedCitationKey(null);
        setExplainState(null);
        setSettingsOpen(false);
        setZoomMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Global two-finger pinch-smaller gesture across ALL screens (Read, Guide, Matrix, Board Grid).
  // Leaves native browser pinch-in (> 100%) untouched and skips Free Canvas (which has its own 35%–200% spatial pinch!).
  useEffect(() => {
    const el = mainZoomRef.current;
    if (!el) return;

    let startDist = 0;
    let startScale = 1;
    let capturing = false;
    let eligible = false;

    // Use physical screenX/screenY (immune to CSS zoom coordinate distortion!)
    const distOf = (touches: TouchList) =>
      Math.hypot(
        touches[1].screenX - touches[0].screenX,
        touches[1].screenY - touches[0].screenY
      );

    const onTouchStart = (e: TouchEvent) => {
      if (!pinchOutEnabledRef.current || e.touches.length !== 2) {
        eligible = false;
        capturing = false;
        return;
      }
      const target = e.target as HTMLElement | null;
      // Let Free Canvas handle its own full 35%–200% spatial pinch-zoom
      if (target?.closest('[data-canvas-pinch="true"]')) {
        eligible = false;
        capturing = false;
        return;
      }
      // If user is currently zoomed IN via native browser zoom, let browser zoom back out to 1.0 first
      const nativeScale = window.visualViewport?.scale ?? 1;
      if (nativeScale > 1.03) {
        eligible = false;
        capturing = false;
        return;
      }
      const d = distOf(e.touches);
      // Require fingers reasonably spread apart so accidental palm/thumb edge touches never trigger
      if (d < 55) {
        eligible = false;
        capturing = false;
        return;
      }
      startDist = d;
      startScale = activeTabZoomRef.current;
      eligible = true;
      // If already zoomed out below 100%, capture both pinching smaller and pinching back up to 100%
      capturing = startScale < 0.995;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!eligible || e.touches.length !== 2) return;
      const curDist = distOf(e.touches);
      const ratio = curDist / startDist;
      if (!capturing) {
        // If fingers move apart at 100% (native pinch-in), permanently disengage for this gesture
        // so pinching back out from a zoomed figure never overshoots below 100%!
        if (ratio > 1.04) {
          eligible = false;
          return;
        }
        // Require a clear deliberate pinch inward (15% closer) before shrinking below 100%
        if (ratio < 0.85) {
          capturing = true;
          // Re-anchor startDist so zoom smoothly eases down from 100% with no sudden jump
          startDist = curDist;
          return;
        }
        return;
      }
      e.preventDefault();
      const next = Math.max(0.55, Math.min(1, startScale * (curDist / startDist)));
      activeTabZoomRef.current = next;
      const key = zoomTabKeyRef.current;
      setTabZooms((prev) => ({ ...prev, [key]: Number(next.toFixed(3)) }));
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (capturing && e.touches.length < 2) {
        const key = zoomTabKeyRef.current;
        const snapped = activeTabZoomRef.current > 0.96 ? 1 : activeTabZoomRef.current;
        setZoomForTab(key, snapped);
      }
      if (e.touches.length < 2) {
        eligible = false;
        capturing = false;
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("pc-theme", theme);
      localStorage.setItem("pc-font", font);
      localStorage.setItem("pc-size", fontSize);
    } catch {
      // ignore
    }
  }, [theme, font, fontSize]);

  const topicPapers = useMemo(
    () => db.papers.filter((p) => p.topicId === activeTopicId),
    [db.papers, activeTopicId]
  );

  const topicPins = useMemo(
    () => db.pins.filter((p) => p.topicId === activeTopicId).sort((a, b) => a.order - b.order),
    [db.pins, activeTopicId]
  );

  const topicMatrixTables = useMemo(
    () => (db.matrixTables || []).filter((mt) => mt.topicId === activeTopicId),
    [db.matrixTables, activeTopicId]
  );

  const topicHistory = useMemo(
    () => (db.aiHistory || []).filter((h) => h.topicId === activeTopicId),
    [db.aiHistory, activeTopicId]
  );

  const topicReadingList = useMemo(
    () => (db.readingList || []).filter((r) => r.topicId === activeTopicId),
    [db.readingList, activeTopicId]
  );

  const isInReadingList = (title: string, arxivId?: string) => {
    const norm = title.toLowerCase().replace(/[^a-z0-9]/g, "");
    return topicReadingList.some(
      (r) =>
        (arxivId && r.arxivId === arxivId) ||
        (norm.length > 8 && r.title.toLowerCase().replace(/[^a-z0-9]/g, "") === norm)
    );
  };

  const compareBasketKeys = useMemo(
    () => new Set(compareBasket.map((item) => item.key)),
    [compareBasket]
  );

  const toggleCompareItem = (item: CompareBasketItem) => {
    setCompareBasket((prev) =>
      prev.some((x) => x.key === item.key)
        ? prev.filter((x) => x.key !== item.key)
        : [...prev, item]
    );
  };

  const activePaper: PaperRecord | undefined = useMemo(() => {
    return topicPapers.find((p) => p.id === activePaperId) || topicPapers[0];
  }, [topicPapers, activePaperId]);

  const activePaperKey = activePaper?.id || null;

  // Continuously save window scrollY while reading a paper (persisted in sessionStorage across reloads)
  useEffect(() => {
    if (activeTab !== "read" || !activePaperKey) return;
    const onScroll = () => {
      scrollByPaperRef.current[activePaperKey] = window.scrollY;
      try {
        sessionStorage.setItem("pc-scrolls", JSON.stringify(scrollByPaperRef.current));
      } catch {
        // ignore
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [activeTab, activePaperKey]);

  // Restore exact saved scrollY whenever returning to "read" (unless jumping to a specific proof paragraph)
  useEffect(() => {
    if (activeTab !== "read" || !activePaperKey) return;
    if (skipNextScrollRestoreRef.current) {
      skipNextScrollRestoreRef.current = false;
      return;
    }
    const savedY = scrollByPaperRef.current[activePaperKey] ?? 0;
    const raf = requestAnimationFrame(() => {
      window.scrollTo({ top: savedY, behavior: "instant" as ScrollBehavior });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTab, activePaperKey]);

  const switchTab = (nextTab: ActiveTab) => {
    if (activeTab === "read" && activePaperKey) {
      scrollByPaperRef.current[activePaperKey] = window.scrollY;
    }
    setActiveTab(nextTab);
    if (nextTab === "pinboard" || nextTab === "matrix") {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  };

  const selectPaperKeepingScroll = (nextPaperId: string) => {
    if (activeTab === "read" && activePaperKey) {
      scrollByPaperRef.current[activePaperKey] = window.scrollY;
    }
    setActivePaperId(nextPaperId);
    if (activeTab !== "read") {
      setActiveTab("read");
    }
  };

  const deterministicComparisons = useMemo(
    () => buildDeterministicComparisons(topicPapers, activePaper),
    [topicPapers, activePaper]
  );

  const selectedCitation: CitationRef | null =
    activePaper && selectedCitationKey ? activePaper.references[selectedCitationKey] || null : null;

  const hasAiKey = settings.hasSavedUserKey || settings.hasServerKey;

  const cycleTheme = () => {
    const order: ReadingTheme[] = ["paper", "sepia", "slate"];
    setTheme(order[(order.indexOf(theme) + 1) % order.length]);
  };

  const handleIngest = async (overrideInput?: string) => {
    const query = (overrideInput ?? arxivInput).trim();
    if (!query) return;
    setIngesting(true);
    setIngestError(null);
    try {
      const res = await fetch("/api/papers/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ arxivInput: query, topicId: activeTopicId, hydrate: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not ingest paper");
      const newPaper = data.paper as PaperRecord;
      setDb((prev) => ({
        ...prev,
        papers: [newPaper, ...prev.papers.filter((p) => p.id !== newPaper.id)],
      }));
      setActivePaperId(newPaper.id);
      setActiveTab("read");
      setSidebarView("library");
      setArxivInput("");
      setShowAddPaperBar(false);
      setMobileLibraryOpen(false);
    } catch (e) {
      setIngestError(e instanceof Error ? e.message : "Ingestion failed");
    } finally {
      setIngesting(false);
    }
  };

  const handleUploadPdf = async (file: File | null | undefined) => {
    if (!file) return;
    setUploadingPdf(true);
    setIngestError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("topicId", activeTopicId);
      const res = await fetch("/api/papers/upload-pdf", {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not parse PDF");
      const newPaper = data.paper as PaperRecord;
      setDb((prev) => ({
        ...prev,
        papers: [newPaper, ...prev.papers.filter((p) => p.id !== newPaper.id)],
      }));
      setActivePaperId(newPaper.id);
      setActiveTab("read");
      setSidebarView("library");
      setShowAddPaperBar(false);
      setMobileLibraryOpen(false);
    } catch (e) {
      setIngestError(e instanceof Error ? e.message : "PDF upload failed");
      setShowAddPaperBar(true);
    } finally {
      setUploadingPdf(false);
      if (pdfFileInputRef.current) pdfFileInputRef.current.value = "";
    }
  };

  const handleCreateTopic = async () => {
    if (!newTopicName.trim()) return;
    try {
      const res = await fetch("/api/topics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newTopicName.trim(), description: "" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      // Reload state cleanly so default matrix tables for the new topic appear immediately
      const stRes = await fetch("/api/state");
      const stData = await stRes.json();
      if (stRes.ok && stData.db) {
        setDb(stData.db);
      } else {
        setDb((prev) => ({ ...prev, topics: [...prev.topics, data.topic] }));
      }
      selectTopic(data.topic.id, true);
      setNewTopicName("");
      setCreatingTopic(false);
    } catch {
      // ignore
    }
  };

  const handleDeletePaper = async (paperId: string) => {
    await fetch(`/api/papers/${encodeURIComponent(paperId)}`, { method: "DELETE" });
    setDb((prev) => ({
      ...prev,
      papers: prev.papers.filter((p) => p.id !== paperId),
      pins: prev.pins.filter((pin) => pin.paperId !== paperId),
    }));
    if (activePaperId === paperId) {
      setActivePaperId(null);
    }
  };

  const handleAnalyzePaperById = async (paperId: string) => {
    setAnalyzingPaperIds((prev) => (prev.includes(paperId) ? prev : [...prev, paperId]));
    setAnalyzeError(null);
    try {
      const res = await fetch(`/api/papers/${encodeURIComponent(paperId)}/analyze`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Analysis failed");
      const updated = data.paper as PaperRecord;
      setDb((prev) => ({
        ...prev,
        papers: prev.papers.map((p) => (p.id === updated.id ? updated : p)),
      }));
    } catch (e) {
      setAnalyzeError(e instanceof Error ? e.message : "Could not analyze paper");
    } finally {
      setAnalyzingPaperIds((prev) => prev.filter((id) => id !== paperId));
    }
  };

  const handleRunAiAnalysis = async () => {
    if (!activePaper) return;
    await handleAnalyzePaperById(activePaper.id);
  };

  const handleGenerateDigest = async (paperId: string) => {
    setGeneratingDigestPaperIds((prev) => (prev.includes(paperId) ? prev : [...prev, paperId]));
    setDigestError(null);
    try {
      const res = await fetch(`/api/papers/${encodeURIComponent(paperId)}/digest`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not build AI reading guide");
      const updated = data.paper as PaperRecord;
      setDb((prev) => ({
        ...prev,
        papers: prev.papers.map((p) => (p.id === updated.id ? updated : p)),
      }));
    } catch (e) {
      setDigestError(e instanceof Error ? e.message : "Failed to build AI reading guide");
    } finally {
      setGeneratingDigestPaperIds((prev) => prev.filter((id) => id !== paperId));
    }
  };

  const handleAnalyzeAllMissing = async () => {
    const targets = topicPapers.filter((p) => !p.aiAnalysis);
    const list = targets.length > 0 ? targets : topicPapers;
    for (const p of list) {
      await handleAnalyzePaperById(p.id);
    }
  };

  const handleLookupCitation = async (refKey: string) => {
    if (!activePaper) return;
    setLookingUpCitation(true);
    setCitationLookupMsg(null);
    try {
      const res = await fetch(`/api/papers/${encodeURIComponent(activePaper.id)}/citation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refKey }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCitationLookupMsg(data.error || "Lookup failed.");
        return;
      }
      const updatedRef = data.citation as CitationRef;
      setDb((prev) => ({
        ...prev,
        papers: prev.papers.map((p) =>
          p.id === activePaper.id
            ? { ...p, references: { ...p.references, [refKey]: updatedRef } }
            : p
        ),
      }));
      if (updatedRef.source === "paper") {
        setCitationLookupMsg("No matching abstract/citation record found on arXiv or Crossref for this entry.");
      }
    } catch {
      setCitationLookupMsg("Network error while looking up citation.");
    } finally {
      setLookingUpCitation(false);
    }
  };

  const handleTogglePinFromPaper = async (item: PinDraftPayload, existingPinId?: string) => {
    if (!activePaper) return;
    if (existingPinId) {
      await handleRemovePin(existingPinId);
      return;
    }
    const res = await fetch("/api/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topicId: activeTopicId,
        paperId: activePaper.id,
        paperTitle: activePaper.title,
        ...item,
        color: item.kind === "figure" ? "sage" : item.kind === "table" ? "amber" : "sand",
      }),
    });
    const data = await res.json();
    if (res.ok && data.pin) {
      setDb((prev) => ({
        ...prev,
        pins: prev.pins.some((p) => p.id === data.pin.id)
          ? prev.pins
          : [...prev.pins, data.pin],
      }));
    }
  };

  const handleUpdatePinLayout = (
    pinId: string,
    patch: Partial<{
      x: number;
      y: number;
      width: number;
      height: number;
      zoom: number;
      zIndex: number;
      title: string;
      content: string;
    }>,
    persist = true
  ) => {
    setDb((prev) => ({
      ...prev,
      pins: prev.pins.map((p) => (p.id === pinId ? { ...p, ...patch } : p)),
    }));
    if (persist) {
      fetch("/api/pins", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pinId, layout: patch }),
      }).catch(() => {});
    }
  };

  const handleBatchUpdatePins = (
    updates: Array<{
      id: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      zoom?: number;
      zIndex?: number;
    }>
  ) => {
    const map = new Map(updates.map((u) => [u.id, u]));
    setDb((prev) => ({
      ...prev,
      pins: prev.pins.map((p) => (map.has(p.id) ? { ...p, ...map.get(p.id) } : p)),
    }));
    fetch("/api/pins", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ batch: updates }),
    }).catch(() => {});
  };

  const handleAddSnapshotPin = async (title: string, dataUrl: string) => {
    const res = await fetch("/api/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topicId: activeTopicId,
        paperId: "note-only",
        paperTitle: "Cropped Canvas Snapshot",
        kind: "figure",
        title,
        content: "",
        imageUrl: dataUrl,
        imageUrls: [dataUrl],
        color: "sage",
      }),
    });
    const data = await res.json();
    if (res.ok && data.pin) {
      setDb((prev) => ({ ...prev, pins: [...prev.pins, data.pin] }));
    }
  };

  const handleAddNotePin = async (title: string, content: string) => {
    const res = await fetch("/api/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topicId: activeTopicId,
        paperId: "note-only",
        paperTitle: "Personal Synthesis Note",
        kind: "note",
        title,
        content,
        color: "slate",
      }),
    });
    const data = await res.json();
    if (res.ok && data.pin) {
      setDb((prev) => ({ ...prev, pins: [...prev.pins, data.pin] }));
    }
  };

  const handleRemovePin = async (pinId: string) => {
    await fetch(`/api/pins?id=${encodeURIComponent(pinId)}`, { method: "DELETE" });
    setDb((prev) => ({ ...prev, pins: prev.pins.filter((p) => p.id !== pinId) }));
  };

  const handleReorderPins = async (orderedIds: string[]) => {
    setDb((prev) => {
      const map = new Map(orderedIds.map((id, idx) => [id, idx]));
      return {
        ...prev,
        pins: prev.pins
          .map((p) => (map.has(p.id) ? { ...p, order: map.get(p.id)! } : p))
          .sort((a, b) => a.order - b.order),
      };
    });
    await fetch("/api/pins", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds }),
    });
  };

  const handlePinComparisonPair = async (comp: SuggestedComparison) => {
    const pA = topicPapers.find((p) => p.id === comp.paperAId);
    const pB = topicPapers.find((p) => p.id === comp.paperBId);
    const toPin = [pA, pB].filter(Boolean) as PaperRecord[];
    for (const p of toPin) {
      const tableOrFig = p.figures.find((f) => f.kind === "table") || p.figures[0];
      const res = await fetch("/api/pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topicId: activeTopicId,
          paperId: p.id,
          paperTitle: p.title,
          kind: tableOrFig ? tableOrFig.kind : "excerpt",
          title: tableOrFig ? `${tableOrFig.label} (${comp.title.slice(0, 32)})` : "Abstract",
          content: tableOrFig ? tableOrFig.caption : p.abstract,
          imageUrl: tableOrFig?.imageUrl,
          tableHtml: tableOrFig?.tableHtml,
          sectionId: tableOrFig?.sectionId,
          sectionLabel: tableOrFig ? tableOrFig.label : "Abstract",
          color: "amber",
        }),
      });
      const data = await res.json();
      if (res.ok && data.pin) {
        setDb((prev) => ({ ...prev, pins: [...prev.pins, data.pin] }));
      }
    }
    setActiveTab("pinboard");
  };

  const handleUpdatePaperNotes = async (
    paperId: string,
    patch: {
      takeaway?: string;
      readPass?: 0 | 1 | 2 | 3;
      matrixOverrides?: Record<string, string>;
      annotations?: PaperAnnotation[];
      highlightedParagraphIds?: string[];
    }
  ) => {
    // Optimistically update local state so highlights & notes feel instantaneous
    setDb((prev) => ({
      ...prev,
      papers: prev.papers.map((p) =>
        p.id === paperId
          ? {
              ...p,
              userNotes: {
                ...p.userNotes,
                ...patch,
                matrixOverrides: {
                  ...p.userNotes.matrixOverrides,
                  ...(patch.matrixOverrides || {}),
                },
              },
            }
          : p
      ),
    }));
    const res = await fetch(`/api/papers/${encodeURIComponent(paperId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userNotes: patch }),
    });
    const data = await res.json();
    if (res.ok && data.paper) {
      setDb((prev) => ({
        ...prev,
        papers: prev.papers.map((p) => (p.id === paperId ? data.paper : p)),
      }));
    }
  };

  // Cycle paper status: 0 (To Read) -> 1 (Skimmed) -> 2 (Read) and auto-sync matching Reading List item!
  const handleCycleReadStatus = async (paper: PaperRecord) => {
    const cur = paper.userNotes.readPass || 0;
    const nextPass: 0 | 1 | 2 = cur === 0 ? 1 : cur === 1 ? 2 : 0;
    await handleUpdatePaperNotes(paper.id, { readPass: nextPass });

    const baseArxiv = paper.arxivId?.replace(/v\d+$/i, "");
    const normTitle = paper.title.toLowerCase().replace(/[^a-z0-9]/g, "");
    const matchingRl = (db.readingList || []).find(
      (r) =>
        r.topicId === paper.topicId &&
        ((baseArxiv && r.arxivId?.replace(/v\d+$/i, "") === baseArxiv) ||
          (normTitle.length > 10 &&
            r.title.toLowerCase().replace(/[^a-z0-9]/g, "").includes(normTitle.slice(0, 28))))
    );
    if (matchingRl) {
      const targetStatus: "to-read" | "done" = nextPass >= 2 ? "done" : "to-read";
      if (matchingRl.status !== targetStatus) {
        setDb((prev) => ({
          ...prev,
          readingList: (prev.readingList || []).map((x) =>
            x.id === matchingRl.id ? { ...x, status: targetStatus } : x
          ),
        }));
        fetch("/api/reading-list", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: matchingRl.id, status: targetStatus }),
        }).catch(() => {});
      }
    }
  };

  const handleJumpToProof = (sectionId?: string, paragraphId?: string) => {
    if (paragraphId || sectionId) {
      skipNextScrollRestoreRef.current = true;
    }
    setActiveTab("read");
    if (paragraphId) {
      setActiveParagraphId(null);
      setTimeout(() => setActiveParagraphId(paragraphId), 30);
    } else if (sectionId) {
      setTimeout(() => {
        const el = document.getElementById(`sec-${sectionId}`);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    }
  };

  const handleJumpToPinSource = (pin: {
    paperId: string;
    kind: string;
    sourceKey?: string;
    title: string;
    sectionLabel?: string;
    sectionId?: string;
    paragraphId?: string;
  }) => {
    if (activeTab === "read" && activePaperKey) {
      scrollByPaperRef.current[activePaperKey] = window.scrollY;
    }
    skipNextScrollRestoreRef.current = true;
    setActivePaperId(pin.paperId);
    setActiveTab("read");

    if (pin.paragraphId) {
      setActiveParagraphId(null);
      setTimeout(() => setActiveParagraphId(pin.paragraphId!), 30);
      return;
    }

    if (pin.kind === "figure" || pin.kind === "table") {
      const figIdMatch = pin.sourceKey?.match(/:fig:(.+)$/);
      setJumpTarget({
        kind: "figure",
        id: figIdMatch ? figIdMatch[1] : undefined,
        label: pin.sectionLabel || pin.title,
        nonce: Date.now(),
      });
      return;
    }

    if (pin.sectionId) {
      setJumpTarget({
        kind: "section",
        id: pin.sectionId,
        nonce: Date.now(),
      });
    }
  };

  const handleJumpToPaperSource = (
    paperId: string,
    sectionId?: string,
    paragraphId?: string
  ) => {
    if (activeTab === "read" && activePaperKey) {
      scrollByPaperRef.current[activePaperKey] = window.scrollY;
    }
    if (paragraphId || sectionId) {
      skipNextScrollRestoreRef.current = true;
    }
    setActivePaperId(paperId);
    handleJumpToProof(sectionId, paragraphId);
  };

  const handleExplainItem = async (target: ExplainTargetPayload) => {
    if (!activePaper) return;
    setExplainState({
      sectionLabel: target.sectionLabel,
      excerpt: target.excerpt,
      imageUrl: target.imageUrl,
      loading: true,
    });
    try {
      const image = target.imageUrl ? await prepareImageForGemini(target.imageUrl) : null;
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topicId: activeTopicId,
          paperId: activePaper.id,
          paperTitle: activePaper.title,
          kind: target.kind,
          title: target.title,
          sectionLabel: target.sectionLabel,
          sectionId: target.sectionId,
          paragraphId: target.paragraphId,
          excerpt: target.excerpt,
          question: target.question,
          tableHtml: target.tableHtml,
          image,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not explain item");
      if (data.entry) {
        const entry = data.entry as AIHistoryEntry;
        setDb((prev) => ({ ...prev, aiHistory: [entry, ...(prev.aiHistory || [])] }));
      }
      setExplainState({
        sectionLabel: target.sectionLabel,
        excerpt: target.excerpt,
        imageUrl: target.imageUrl,
        loading: false,
        answer: data.explanation,
        modelUsed: data.model,
      });
    } catch (e) {
      setExplainState({
        sectionLabel: target.sectionLabel,
        excerpt: target.excerpt,
        imageUrl: target.imageUrl,
        loading: false,
        error: e instanceof Error ? e.message : "Failed to explain",
      });
    }
  };

  const handleToggleStarHistory = async (id: string, starred: boolean) => {
    setDb((prev) => ({
      ...prev,
      aiHistory: (prev.aiHistory || []).map((h) => (h.id === id ? { ...h, starred } : h)),
    }));
    await fetch("/api/history", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, starred }),
    }).catch(() => {});
  };

  const handleDeleteHistory = async (id: string) => {
    setDb((prev) => ({
      ...prev,
      aiHistory: (prev.aiHistory || []).filter((h) => h.id !== id),
    }));
    await fetch(`/api/history?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  };

  const handleAddToReadingList = async (payload: {
    title: string;
    authors?: string;
    year?: number;
    venue?: string;
    citationCount?: number;
    arxivId?: string;
    url?: string;
    sourceNote?: string;
  }) => {
    setAddingReadingItem(true);
    try {
      const res = await fetch("/api/reading-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          topicId: activeTopicId,
          ...payload,
        }),
      });
      const data = await res.json();
      if (res.ok && data.item) {
        const item = data.item as ReadingListItem;
        setDb((prev) => ({
          ...prev,
          readingList: [
            item,
            ...(prev.readingList || []).filter((x) => x.id !== item.id),
          ],
        }));
      }
    } finally {
      setAddingReadingItem(false);
    }
  };

  const handleToggleReadingStatus = async (item: ReadingListItem) => {
    const nextStatus = item.status === "done" ? "to-read" : "done";
    setDb((prev) => ({
      ...prev,
      readingList: (prev.readingList || []).map((x) =>
        x.id === item.id ? { ...x, status: nextStatus } : x
      ),
    }));
    await fetch("/api/reading-list", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, status: nextStatus }),
    }).catch(() => {});
  };

  const handleRemoveReadingItem = async (id: string) => {
    setDb((prev) => ({
      ...prev,
      readingList: (prev.readingList || []).filter((x) => x.id !== id),
    }));
    await fetch(`/api/reading-list?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(
      () => {}
    );
  };

  const handleCheckReadingItemArxiv = async (id: string) => {
    setCheckingArxivId(id);
    try {
      const res = await fetch("/api/reading-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "checkArxiv", id }),
      });
      const data = await res.json();
      if (res.ok && data.item) {
        setDb((prev) => ({
          ...prev,
          readingList: (prev.readingList || []).map((x) => (x.id === id ? data.item : x)),
        }));
      }
    } finally {
      setCheckingArxivId(null);
    }
  };

  const handleOpenReadingItemInReader = async (item: ReadingListItem) => {
    if (!item.arxivId) return;
    const baseId = item.arxivId.replace(/v\d+$/i, "");
    const alreadyLoaded = topicPapers.find(
      (p) => p.arxivId?.replace(/v\d+$/i, "") === baseId
    );
    if (alreadyLoaded) {
      selectPaperKeepingScroll(alreadyLoaded.id);
      setMobileLibraryOpen(false);
      return;
    }
    setOpeningReadingId(item.id);
    try {
      await handleIngest(item.arxivId);
    } finally {
      setOpeningReadingId(null);
    }
  };

  const handleJumpToHistorySource = (ref: AIHistorySourceRef) => {
    handleJumpToPinSource({
      paperId: ref.paperId,
      kind: ref.kind,
      title: ref.title,
      sectionLabel: ref.sectionLabel,
      sectionId: ref.sectionId,
      paragraphId: ref.paragraphId,
    });
  };

  const ThemeIcon = theme === "paper" ? Sun : theme === "sepia" ? Sunrise : Moon;

  return (
    <div className="min-h-screen flex flex-col pb-20 lg:pb-6">
      {/* Hidden PDF File Picker (triggered by Upload PDF buttons anywhere) */}
      <input
        ref={pdfFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => handleUploadPdf(e.target.files?.[0])}
      />

      {/* Calm Sticky Header */}
      <header
        ref={headerRef}
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-elevated) 92%, transparent)",
          borderColor: "var(--border)",
        }}
      >
        <div className="max-w-[1440px] mx-auto px-2.5 sm:px-5 py-2 flex items-center justify-between gap-1.5 sm:gap-2.5">
          {/* Brand + Topic Switcher + Mobile Library Drawer Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 lg:flex-initial">
            <button
              type="button"
              onClick={() => setMobileLibraryOpen(true)}
              title="Open Library & Reading List"
              className="lg:hidden inline-flex items-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium cursor-pointer shrink-0 h-8"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            >
              <Library className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
              <span className="hidden min-[370px]:inline">Library</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLeftRailDesktop((v) => !v)}
              title={showLeftRailDesktop ? "Collapse Library sidebar" : "Show Library sidebar"}
              className="hidden lg:inline-flex h-8 w-8 rounded-xl items-center justify-center shrink-0 border cursor-pointer hover:opacity-85"
              style={{
                backgroundColor: showLeftRailDesktop ? "var(--accent-soft)" : "var(--bg)",
                borderColor: "var(--border)",
              }}
            >
              <Compass className="h-4 w-4" style={{ color: "var(--accent-ink)" }} />
            </button>
            <div className="min-w-0 flex-1 lg:flex-initial">
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                <span className="text-sm font-semibold tracking-tight hidden sm:inline shrink-0">
                  PaperCompass
                </span>
                <select
                  value={activeTopicId}
                  onChange={(e) => selectTopic(e.target.value, true)}
                  aria-label="Active topic board"
                  className="rounded-lg border px-2 py-1 text-xs font-medium outline-none h-8 min-w-0 flex-1 max-w-[140px] sm:max-w-[220px] truncate whitespace-nowrap"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--border)",
                    color: "var(--ink)",
                  }}
                >
                  {db.topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setCreatingTopic((v) => !v)}
                  title="New topic board"
                  className="p-1.5 rounded-lg border hover:opacity-80 cursor-pointer shrink-0 h-8 w-8 inline-flex items-center justify-center"
                  style={{ borderColor: "var(--border)", backgroundColor: "var(--bg)" }}
                >
                  <FolderPlus className="h-3.5 w-3.5" style={{ color: "var(--ink-muted)" }} />
                </button>
              </div>
            </div>
          </div>

          {/* Desktop Center Mode Tabs */}
          <nav
            className="hidden lg:flex items-center rounded-xl border p-0.5"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            {(
              [
                { id: "read", label: "Read & Guide", icon: BookOpen },
                { id: "pinboard", label: `Compare Pinboard (${topicPins.length})`, icon: Pin },
                { id: "matrix", label: `Topic Matrix (${topicPapers.length})`, icon: Grid2x2 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active =
                activeTab === tab.id || (tab.id === "read" && activeTab === "related");
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                    color: active ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right Controls: + Add Paper + Guide Toggle + Theme + Settings */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowAddPaperBar((v) => !v)}
              title="Paste arXiv URL or ID to add a paper"
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer text-white hover:opacity-90"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add Paper</span>
            </button>

            {activeTab !== "pinboard" && activeTab !== "matrix" && (
              <button
                type="button"
                onClick={() => setShowGuideDesktop((v) => !v)}
                title={showGuideDesktop ? "Collapse right Guide panel" : "Show right Guide panel"}
                className="hidden xl:inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer hover:opacity-80"
                style={{
                  backgroundColor: showGuideDesktop ? "var(--bg-subtle)" : "var(--bg)",
                  borderColor: "var(--border)",
                  color: "var(--ink-muted)",
                }}
              >
                <GitCompareArrows className="h-3.5 w-3.5" />
                <span>{showGuideDesktop ? "Hide Guide" : "Show Guide"}</span>
              </button>
            )}

            {/* Compact 1-Handed Screen Scale / Pinch-Smaller Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setZoomMenuOpen((v) => !v)}
                title={`Screen scale (${activeTabLabel}: ${Math.round(activeTabZoom * 100)}%) — pinch smaller on phone or tap here`}
                className="inline-flex items-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium cursor-pointer hover:opacity-80 h-8"
                style={{
                  backgroundColor: activeTabZoom < 0.99 ? "var(--accent-soft)" : "var(--bg)",
                  borderColor: activeTabZoom < 0.99 ? "var(--accent)" : "var(--border)",
                  color: activeTabZoom < 0.99 ? "var(--accent-ink)" : "var(--ink-muted)",
                }}
              >
                <ZoomOut className="h-3.5 w-3.5" />
                {activeTabZoom < 0.99 && (
                  <span className="hidden sm:inline font-mono-code text-[11px]">
                    {Math.round(activeTabZoom * 100)}%
                  </span>
                )}
              </button>

              {zoomMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setZoomMenuOpen(false)}
                  />
                  <div
                    className="absolute right-0 mt-1.5 z-50 w-56 rounded-2xl border p-3 shadow-xl space-y-2.5"
                    style={{
                      backgroundColor: "var(--bg-elevated)",
                      borderColor: "var(--border-strong)",
                    }}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold">Scale · {activeTabLabel}</span>
                      <span className="font-mono-code" style={{ color: "var(--ink-muted)" }}>
                        {Math.round(activeTabZoom * 100)}%
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setZoomForTab(zoomTabKey, activeTabZoom - 0.1)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-medium cursor-pointer hover:opacity-80"
                        style={{
                          backgroundColor: "var(--bg)",
                          borderColor: "var(--border)",
                        }}
                      >
                        <ZoomOut className="h-3.5 w-3.5" />
                        Smaller
                      </button>
                      <button
                        type="button"
                        onClick={() => setZoomForTab(zoomTabKey, activeTabZoom + 0.1)}
                        disabled={activeTabZoom >= 1}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-medium cursor-pointer hover:opacity-80 disabled:opacity-40"
                        style={{
                          backgroundColor: "var(--bg)",
                          borderColor: "var(--border)",
                        }}
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                        Larger
                      </button>
                    </div>

                    <div className="grid grid-cols-4 gap-1">
                      {[0.6, 0.75, 0.85, 1].map((z) => {
                        const active = Math.abs(activeTabZoom - z) < 0.03;
                        return (
                          <button
                            key={z}
                            type="button"
                            onClick={() => {
                              if (z === 1) {
                                resetAllZooms();
                                setZoomMenuOpen(false);
                              } else {
                                setZoomForTab(zoomTabKey, z);
                              }
                            }}
                            className="rounded-lg border py-1 text-[11px] font-mono-code font-medium cursor-pointer"
                            style={{
                              backgroundColor: active ? "var(--accent-soft)" : "var(--bg)",
                              borderColor: active ? "var(--accent)" : "var(--border)",
                              color: active ? "var(--accent-ink)" : "var(--ink-muted)",
                            }}
                          >
                            {Math.round(z * 100)}%
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t text-[11px]" style={{ borderColor: "var(--border)" }}>
                      <span style={{ color: "var(--ink-muted)" }}>Two-finger pinch-out</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !pinchOutEnabled;
                          setPinchOutEnabled(next);
                          try {
                            localStorage.setItem("pc-pinch-out-v2", next ? "on" : "off");
                          } catch {
                            // ignore
                          }
                        }}
                        className="rounded-md border px-2 py-0.5 text-[10px] font-semibold cursor-pointer"
                        style={{
                          backgroundColor: pinchOutEnabled ? "var(--accent-soft)" : "var(--bg)",
                          borderColor: pinchOutEnabled ? "var(--accent)" : "var(--border)",
                          color: pinchOutEnabled ? "var(--accent-ink)" : "var(--ink-muted)",
                        }}
                      >
                        {pinchOutEnabled ? "On" : "Off"}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${theme} (tap to switch)`}
              className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer hover:opacity-80"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink-muted)",
              }}
            >
              <ThemeIcon className="h-3.5 w-3.5" />
              <span className="hidden md:inline capitalize">{theme}</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer hover:opacity-80"
              style={{
                backgroundColor: hasAiKey ? "var(--accent-soft)" : "var(--bg)",
                borderColor: hasAiKey ? "var(--accent)" : "var(--border)",
                color: hasAiKey ? "var(--accent-ink)" : "var(--ink-muted)",
              }}
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{hasAiKey ? "AI Ready" : "Zero-Key"}</span>
            </button>
          </div>
        </div>

        {/* Inline New Topic Bar */}
        {creatingTopic && (
          <div
            className="max-w-[1440px] mx-auto px-3 sm:px-5 pb-2.5 flex items-center gap-2"
          >
            <input
              autoFocus
              value={newTopicName}
              onChange={(e) => setNewTopicName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreateTopic()}
              placeholder="New topic name (e.g., VLM Spatial Hallucination)"
              className="flex-1 max-w-sm rounded-xl border px-3 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--accent)",
                color: "var(--ink)",
              }}
            />
            <button
              type="button"
              onClick={handleCreateTopic}
              className="rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreatingTopic(false)}
              className="rounded-xl border px-2.5 py-1.5 text-xs cursor-pointer"
              style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
            >
              Cancel
            </button>
          </div>
        )}

        {/* Expandable Quick arXiv Ingest Bar (tucked behind + Add Paper so header stays ultra-slim!) */}
        {showAddPaperBar && (
          <div
            className="border-t"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--bg)" }}
          >
            <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleIngest();
                }}
                className="flex items-center gap-1.5 flex-1 min-w-[240px]"
              >
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: "var(--ink-soft)" }}
                  />
                  <input
                    autoFocus
                    type="text"
                    value={arxivInput}
                    onChange={(e) => setArxivInput(e.target.value)}
                    placeholder="Paste arXiv ID/URL or free PDF link (CVF, OpenReview)…"
                    className="w-full rounded-xl border pl-8 pr-3 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: "var(--bg-elevated)",
                      borderColor: "var(--accent)",
                      color: "var(--ink)",
                    }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={ingesting || uploadingPdf || !arxivInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50 shrink-0"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  {ingesting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {ingesting ? "Fetching…" : "Fetch"}
                </button>
                <button
                  type="button"
                  disabled={ingesting || uploadingPdf}
                  onClick={() => pdfFileInputRef.current?.click()}
                  title="Upload any local PDF (e.g. IEEE TIP MISTNet or DTUM)"
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer hover:opacity-85 disabled:opacity-50 shrink-0"
                  style={{
                    backgroundColor: "var(--warm-soft)",
                    borderColor: "var(--warm)",
                    color: "var(--warm)",
                  }}
                >
                  {uploadingPdf ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {uploadingPdf ? "Reading PDF…" : "Upload PDF"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddPaperBar(false)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ color: "var(--ink-muted)" }}
                  aria-label="Close add paper bar"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>

              {ingestError && (
                <span className="text-xs font-medium" style={{ color: "var(--warn)" }}>
                  {ingestError}
                </span>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Content Shell (Per-tab pinch-smaller scale via CSS zoom!) */}
      <main
        ref={mainZoomRef}
        className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-5 py-4"
        style={
          {
            "--pc-zoom": activeTabZoom,
            "--pc-header-h": `${headerHeight}px`,
            ...(activeTabZoom < 0.999 ? { zoom: activeTabZoom } : {}),
          } as React.CSSProperties
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Library / Reading List Rail (Collapsible on desktop; slide-over drawer on mobile!) */}
          <aside
            className={`${
              mobileLibraryOpen
                ? "fixed inset-0 z-50 flex lg:static lg:inset-auto lg:z-auto"
                : "hidden"
            } ${showLeftRailDesktop ? "lg:block lg:col-span-3 xl:col-span-2" : "lg:hidden"} lg:sticky lg:top-[68px]`}
            style={
              mobileLibraryOpen
                ? {
                    backgroundColor: "rgba(20, 18, 15, 0.42)",
                    ...(activeTabZoom < 0.999 ? { zoom: 1 / activeTabZoom } : {}),
                  }
                : undefined
            }
            onClick={() => mobileLibraryOpen && setMobileLibraryOpen(false)}
          >
            <div
              className={`rounded-2xl border p-3 space-y-2.5 ${
                mobileLibraryOpen ? "w-80 max-w-[85vw] h-full rounded-none rounded-r-2xl overflow-y-auto" : ""
              }`}
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              {mobileLibraryOpen && (
                <div className="flex items-center justify-between pb-1 border-b lg:hidden" style={{ borderColor: "var(--border)" }}>
                  <span className="text-xs font-semibold">Library & Reading List</span>
                  <button
                    type="button"
                    onClick={() => setMobileLibraryOpen(false)}
                    className="p-1 rounded-lg cursor-pointer"
                    style={{ backgroundColor: "var(--bg-subtle)" }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              {/* Library vs Reading List 2-Pill Switcher */}
              <div
                className="grid grid-cols-2 rounded-xl border p-0.5"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                <button
                  type="button"
                  onClick={() => setSidebarView("library")}
                  className="rounded-lg py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                  style={{
                    backgroundColor:
                      sidebarView === "library" ? "var(--bg-elevated)" : "transparent",
                    color: sidebarView === "library" ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  Library ({topicPapers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarView("reading-list")}
                  className="rounded-lg py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                  style={{
                    backgroundColor:
                      sidebarView === "reading-list" ? "var(--bg-elevated)" : "transparent",
                    color: sidebarView === "reading-list" ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  Reading List ({topicReadingList.filter((r) => r.status !== "done").length})
                </button>
              </div>

              {sidebarView === "reading-list" ? (
                <div className="space-y-2.5">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!readingListInput.trim()) return;
                      const txt = readingListInput.trim();
                      setReadingListInput("");
                      await handleAddToReadingList({ title: txt });
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={readingListInput}
                      onChange={(e) => setReadingListInput(e.target.value)}
                      placeholder="Queue title or arXiv ID…"
                      className="flex-1 min-w-0 rounded-lg border px-2 py-1 text-[11px] outline-none"
                      style={{
                        backgroundColor: "var(--bg)",
                        borderColor: "var(--border)",
                        color: "var(--ink)",
                      }}
                    />
                    <button
                      type="submit"
                      disabled={addingReadingItem || !readingListInput.trim()}
                      className="p-1.5 rounded-lg text-white cursor-pointer disabled:opacity-50 shrink-0"
                      style={{ backgroundColor: "var(--accent)" }}
                      title="Add to reading list"
                    >
                      {addingReadingItem ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Plus className="h-3 w-3" />
                      )}
                    </button>
                  </form>

                  {ingestError && (
                    <div
                      className="rounded-lg border px-2.5 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--warn-soft)",
                        borderColor: "var(--warn)",
                        color: "var(--warn)",
                      }}
                    >
                      {ingestError}
                    </div>
                  )}

                  {topicReadingList.length === 0 ? (
                    <p className="text-[11px] leading-relaxed py-2" style={{ color: "var(--ink-muted)" }}>
                      Tap any <span className="font-medium">[citation]</span> while reading and hit{" "}
                      <strong>+ Reading List</strong> to queue papers for later. arXiv papers get a 1-tap open badge!
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-[62vh] overflow-y-auto pr-0.5">
                      {topicReadingList.map((item) => {
                        const baseItemArxiv = item.arxivId?.replace(/v\d+$/i, "");
                        const loadedPaper = baseItemArxiv
                          ? topicPapers.find(
                              (p) => p.arxivId?.replace(/v\d+$/i, "") === baseItemArxiv
                            )
                          : undefined;
                        const isOpeningThis = openingReadingId === item.id;
                        return (
                          <div
                            key={item.id}
                            className="rounded-xl border p-2.5 space-y-1.5"
                            style={{
                              backgroundColor: "var(--bg)",
                              borderColor: "var(--border)",
                              opacity: item.status === "done" ? 0.65 : 1,
                            }}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <p
                                className={`text-xs font-semibold leading-snug line-clamp-2 ${
                                  item.status === "done" ? "line-through" : ""
                                }`}
                              >
                                {item.title}
                              </p>
                              <button
                                type="button"
                                onClick={() => handleRemoveReadingItem(item.id)}
                                className="p-0.5 opacity-45 hover:opacity-100 cursor-pointer shrink-0"
                                style={{ color: "var(--warm)" }}
                                title="Remove from reading list"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>

                            {item.sourceNote && (
                              <p className="text-[10px]" style={{ color: "var(--ink-soft)" }}>
                                {item.sourceNote}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-1 text-[10px]" style={{ color: "var(--ink-muted)" }}>
                              {item.year && <span>{item.year}</span>}
                              {typeof item.citationCount === "number" && (
                                <span>· {item.citationCount.toLocaleString()} cites</span>
                              )}
                            </div>

                            {/* Smart arXiv Symbol (1-Tap Direct Open in Reader!) or External Link */}
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {item.arxivId ? (
                                <button
                                  type="button"
                                  disabled={ingesting}
                                  onClick={() => handleOpenReadingItemInReader(item)}
                                  title={`Open arXiv:${item.arxivId} directly in PaperCompass`}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold cursor-pointer hover:opacity-85 disabled:opacity-60"
                                  style={{
                                    backgroundColor: loadedPaper
                                      ? "var(--accent-soft)"
                                      : "var(--accent)",
                                    color: loadedPaper ? "var(--accent-ink)" : "#ffffff",
                                  }}
                                >
                                  {isOpeningThis ? (
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                  ) : (
                                    <FileText className="h-2.5 w-2.5" />
                                  )}
                                  {isOpeningThis
                                    ? "Fetching…"
                                    : loadedPaper
                                    ? "arXiv · Read"
                                    : "arXiv · Open"}
                                </button>
                              ) : (
                                <>
                                  <a
                                    href={
                                      item.url ||
                                      `https://scholar.google.com/scholar?q=${encodeURIComponent(
                                        item.title
                                      )}`
                                    }
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium hover:opacity-80"
                                    style={{
                                      borderColor: "var(--border-strong)",
                                      color: "var(--ink-muted)",
                                    }}
                                  >
                                    {item.url ? "DOI / Web" : "Scholar"}
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                  <button
                                    type="button"
                                    disabled={checkingArxivId === item.id}
                                    onClick={() => handleCheckReadingItemArxiv(item.id)}
                                    title="Check if this paper has an arXiv preprint"
                                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] cursor-pointer hover:opacity-80"
                                    style={{
                                      backgroundColor: "var(--bg-subtle)",
                                      color: "var(--ink-muted)",
                                    }}
                                  >
                                    {checkingArxivId === item.id ? (
                                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                    ) : (
                                      <Search className="h-2.5 w-2.5" />
                                    )}
                                    arXiv?
                                  </button>
                                </>
                              )}

                              <button
                                type="button"
                                onClick={() => handleToggleReadingStatus(item)}
                                className="ml-auto inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium cursor-pointer"
                                style={{
                                  backgroundColor:
                                    item.status === "done"
                                      ? "var(--accent-soft)"
                                      : "var(--bg-subtle)",
                                  color:
                                    item.status === "done"
                                      ? "var(--accent-ink)"
                                      : "var(--ink-soft)",
                                }}
                              >
                                <Check className="h-2.5 w-2.5" />
                                {item.status === "done" ? "Done" : "To Read"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : topicPapers.length === 0 ? (
                <div className="space-y-2.5 py-2">
                  <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                    No papers in this topic yet. Paste an arXiv ID above or try a 1-tap starter:
                  </p>
                  <div className="space-y-1.5">
                    {QUICK_STARTER_ARXIV.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={ingesting}
                        onClick={() => handleIngest(item.id)}
                        className="w-full text-left rounded-xl border px-2.5 py-2 text-xs hover:opacity-85 cursor-pointer transition-opacity"
                        style={{
                          backgroundColor: "var(--bg)",
                          borderColor: "var(--border)",
                        }}
                      >
                        <div className="font-medium">{item.label}</div>
                        <div className="text-[10px] font-mono-code" style={{ color: "var(--ink-soft)" }}>
                          arXiv:{item.id}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-[68vh] overflow-y-auto pr-0.5">
                  {topicPapers.map((p) => {
                    const selected = activePaper?.id === p.id;
                    return (
                      <div
                        key={p.id}
                        className="group rounded-xl border p-2.5 transition-colors"
                        style={{
                          backgroundColor: selected ? "var(--accent-soft)" : "var(--bg)",
                          borderColor: selected ? "var(--accent)" : "var(--border)",
                        }}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              selectPaperKeepingScroll(p.id);
                              setMobileLibraryOpen(false);
                            }}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <p
                              className="text-xs font-semibold leading-snug line-clamp-2"
                              style={{
                                color: selected ? "var(--accent-ink)" : "var(--ink)",
                              }}
                            >
                              {p.title}
                            </p>
                            <div
                              className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              <span>{p.year}</span>
                              {p.benchmarksDetected.slice(0, 2).map((b) => (
                                <span
                                  key={b}
                                  className="rounded px-1 py-0.2"
                                  style={{ backgroundColor: "var(--bg-subtle)" }}
                                >
                                  {b}
                                </span>
                              ))}
                              {p.aiAnalysis && (
                                <span style={{ color: "var(--ai)" }}>· AI Verified</span>
                              )}
                            </div>
                          </button>

                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCycleReadStatus(p);
                              }}
                              title="Tap to cycle: To Read → Skimmed → Read"
                              className="inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium cursor-pointer hover:opacity-85"
                              style={{
                                backgroundColor:
                                  (p.userNotes.readPass || 0) >= 2
                                    ? "var(--accent)"
                                    : (p.userNotes.readPass || 0) === 1
                                    ? "var(--warm-soft)"
                                    : "var(--bg-elevated)",
                                borderColor:
                                  (p.userNotes.readPass || 0) >= 2
                                    ? "var(--accent)"
                                    : (p.userNotes.readPass || 0) === 1
                                    ? "var(--warm)"
                                    : "var(--border)",
                                color:
                                  (p.userNotes.readPass || 0) >= 2
                                    ? "#ffffff"
                                    : (p.userNotes.readPass || 0) === 1
                                    ? "var(--warm)"
                                    : "var(--ink-soft)",
                              }}
                            >
                              {(p.userNotes.readPass || 0) >= 2 && <Check className="h-2.5 w-2.5" />}
                              {(p.userNotes.readPass || 0) >= 2
                                ? "Read"
                                : (p.userNotes.readPass || 0) === 1
                                ? "Skimmed"
                                : "To Read"}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeletePaper(p.id)}
                              title="Remove paper"
                              className="opacity-30 sm:opacity-0 sm:group-hover:opacity-100 p-0.5 rounded cursor-pointer hover:opacity-100"
                              style={{ color: "var(--warm)" }}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Center + Right Workspace (Expands smoothly when Library or Guide is collapsed!) */}
          <div className={showLeftRailDesktop ? "lg:col-span-9 xl:col-span-10" : "lg:col-span-12"}>
            {activeTab === "pinboard" && (
              <ComparePinboard
                key={activeTopicId}
                topicId={activeTopicId}
                pins={topicPins}
                papers={topicPapers}
                compareBasketKeys={compareBasketKeys}
                onToggleCompareItem={toggleCompareItem}
                onAddNotePin={handleAddNotePin}
                onAddSnapshotPin={handleAddSnapshotPin}
                onRemovePin={handleRemovePin}
                onReorderPins={handleReorderPins}
                onUpdatePinLayout={handleUpdatePinLayout}
                onBatchUpdatePins={handleBatchUpdatePins}
                onJumpToSource={handleJumpToPinSource}
              />
            )}

            {activeTab === "matrix" && (
              <TopicMatrix
                key={activeTopicId}
                topicId={activeTopicId}
                tables={topicMatrixTables}
                papers={topicPapers}
                hasAiKey={hasAiKey}
                onTablesChanged={(updater) =>
                  setDb((prev) => {
                    const other = (prev.matrixTables || []).filter(
                      (mt) => mt.topicId !== activeTopicId
                    );
                    const current = (prev.matrixTables || []).filter(
                      (mt) => mt.topicId === activeTopicId
                    );
                    return { ...prev, matrixTables: [...other, ...updater(current)] };
                  })
                }
                onOpenSettings={() => setSettingsOpen(true)}
                onSelectPaper={(pid, paraId) => handleJumpToPaperSource(pid, undefined, paraId)}
                onUpdatePaperNotes={handleUpdatePaperNotes}
              />
            )}

            {!activePaper && activeTab !== "pinboard" && activeTab !== "matrix" && (
              <div
                className="rounded-2xl border p-8 sm:p-12 text-center space-y-4"
                style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              >
                <Compass className="h-8 w-8 mx-auto" style={{ color: "var(--accent)" }} />
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h2 className="text-lg font-semibold">Calm, Verified Paper Reading</h2>
                  <p className="text-xs sm:text-sm leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                    Upload any local PDF (like IEEE TIP papers), paste an arXiv/PDF link via{" "}
                    <strong>+ Add Paper</strong>, or open a queued paper straight from your{" "}
                    <strong>Reading List</strong>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    disabled={uploadingPdf}
                    onClick={() => pdfFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white cursor-pointer hover:opacity-90 disabled:opacity-50"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    {uploadingPdf ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    {uploadingPdf ? "Reading PDF…" : "Upload PDF Paper"}
                  </button>

                  {topicReadingList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSidebarView("reading-list");
                        if (window.innerWidth < 1024) {
                          setMobileLibraryOpen(true);
                        } else {
                          setShowLeftRailDesktop(true);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium cursor-pointer hover:opacity-85"
                      style={{
                        backgroundColor: "var(--warm-soft)",
                        borderColor: "var(--warm)",
                        color: "var(--warm)",
                      }}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      Open Reading List ({topicReadingList.length})
                    </button>
                  )}

                  {topicReadingList.length === 0 &&
                    QUICK_STARTER_ARXIV.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={ingesting}
                        onClick={() => handleIngest(item.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium cursor-pointer hover:opacity-80"
                        style={{
                          backgroundColor: "var(--bg)",
                          borderColor: "var(--border-strong)",
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                        {item.label}
                      </button>
                    ))}
                </div>
              </div>
            )}

            {activePaper && (
              /* Kept mounted while switching to Pinboard/Matrix so exact reading position & drawers stay intact! */
              <div
                className={`${
                  activeTab === "pinboard" || activeTab === "matrix" ? "hidden" : "grid"
                } grid-cols-1 xl:grid-cols-12 gap-4 items-start`}
              >
                <div
                  className={`${
                    activeTab === "related" ? "hidden xl:block" : "block"
                  } ${showGuideDesktop ? "xl:col-span-7" : "xl:col-span-12 max-w-4xl mx-auto w-full"}`}
                >
                  <PaperReader
                    paper={activePaper}
                    pins={topicPins}
                    compareBasketKeys={compareBasketKeys}
                    font={font}
                    fontSize={fontSize}
                    activeParagraphId={activeParagraphId}
                    jumpTarget={jumpTarget}
                    hasAiKey={hasAiKey}
                    generatingDigest={generatingDigestPaperIds.includes(activePaper.id)}
                    digestError={digestError}
                    onGenerateDigest={() => handleGenerateDigest(activePaper.id)}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onUpdatePaperAnnotations={(patch) =>
                      handleUpdatePaperNotes(activePaper.id, patch)
                    }
                    onCycleReadStatus={() => handleCycleReadStatus(activePaper)}
                    onSelectCitation={(k) => {
                      setCitationLookupMsg(null);
                      setSelectedCitationKey(k);
                    }}
                    onTogglePinItem={handleTogglePinFromPaper}
                    onToggleCompareItem={toggleCompareItem}
                    onExplainItem={handleExplainItem}
                  />
                </div>

                <div
                  className={`${
                    activeTab === "read"
                      ? showGuideDesktop
                        ? "hidden xl:block"
                        : "hidden"
                      : "block"
                  } xl:col-span-5 xl:sticky xl:top-[68px] xl:max-h-[calc(100vh-84px)] xl:overflow-y-auto xl:pr-1`}
                >
                  <RelatedWorkPanel
                    paper={activePaper}
                    allTopicPapers={topicPapers}
                    deterministicComparisons={deterministicComparisons}
                    hasAiKey={hasAiKey}
                    analyzing={analyzingPaperIds.includes(activePaper.id)}
                    analyzeError={analyzeError}
                    onRunAiAnalysis={handleRunAiAnalysis}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onSelectCitation={(k) => {
                      setCitationLookupMsg(null);
                      setSelectedCitationKey(k);
                    }}
                    onJumpToProof={handleJumpToProof}
                    onSelectPaper={(pid, paraId) => handleJumpToPaperSource(pid, undefined, paraId)}
                    onPinComparisonPair={handlePinComparisonPair}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar (4 Crisp Distinct Tabs — Library/Reading List lives in top drawer!) */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t px-2 py-1.5 flex items-center justify-around"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderColor: "var(--border)",
        }}
      >
        {(
          [
            { id: "read", label: "Read", icon: BookOpen },
            { id: "related", label: "Guide", icon: GitCompareArrows },
            { id: "pinboard", label: `Board (${topicPins.length})`, icon: Pin },
            { id: "matrix", label: "Matrix", icon: Grid2x2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchTab(tab.id)}
              className="flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl text-[10px] font-medium cursor-pointer"
              style={{
                color: active ? "var(--accent-ink)" : "var(--ink-muted)",
                backgroundColor: active ? "var(--accent-soft)" : "transparent",
              }}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Citation Inspection Bottom-Sheet / Modal (100% Deterministic!) */}
      {selectedCitation && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          style={{ backgroundColor: "rgba(20, 18, 15, 0.42)" }}
          onClick={() => setSelectedCitationKey(null)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border p-5 space-y-3 shadow-xl max-h-[82vh] overflow-y-auto"
            style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                  >
                    Citation [{selectedCitation.number}]
                  </span>
                  <span
                    className="rounded-md px-2 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
                  >
                    {selectedCitation.source === "arxiv"
                      ? "Verified · arXiv + Crossref"
                      : selectedCitation.source === "crossref"
                      ? "Verified · Crossref"
                      : selectedCitation.source === "openalex"
                      ? "Verified · OpenAlex"
                      : "Verified · Paper Bibliography"}
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-semibold leading-snug">
                  {selectedCitation.title}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close citation details"
                onClick={() => setSelectedCitationKey(null)}
                className="p-1.5 rounded-lg cursor-pointer"
                style={{ backgroundColor: "var(--bg-subtle)" }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedCitation.authors && (
              <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                {selectedCitation.authors}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--ink-muted)" }}>
              {selectedCitation.year && <span>Year: {selectedCitation.year}</span>}
              {selectedCitation.venue && <span>· {selectedCitation.venue}</span>}
              {typeof selectedCitation.citationCount === "number" && (
                <span>· {selectedCitation.citationCount.toLocaleString()} citations</span>
              )}
            </div>

            {selectedCitation.abstract ? (
              <div
                className="rounded-xl border p-3 space-y-1"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                <span className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ink-soft)" }}>
                  Abstract
                </span>
                <p className="text-xs leading-relaxed font-reading-serif text-[13.5px]">
                  {selectedCitation.abstract}
                </p>
              </div>
            ) : (
              <div
                className="rounded-xl border p-3 text-xs leading-relaxed"
                style={{
                  backgroundColor: "var(--bg)",
                  borderColor: "var(--border)",
                  color: "var(--ink-muted)",
                }}
              >
                {selectedCitation.rawText}
              </div>
            )}

            {citationLookupMsg && (
              <p className="text-xs" style={{ color: "var(--warn)" }}>
                {citationLookupMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {(selectedCitation.source === "paper" || !selectedCitation.abstract) && (
                <button
                  type="button"
                  disabled={lookingUpCitation}
                  onClick={() => handleLookupCitation(selectedCitation.key)}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  {lookingUpCitation && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {lookingUpCitation ? "Searching arXiv & Crossref…" : "Fetch Abstract & Citations"}
                </button>
              )}

              <button
                type="button"
                disabled={addingReadingItem}
                onClick={() => {
                  const alreadySaved = isInReadingList(
                    selectedCitation.title,
                    selectedCitation.arxivId
                  );
                  if (alreadySaved) {
                    setSelectedCitationKey(null);
                    setSidebarView("reading-list");
                    if (window.innerWidth < 1024) {
                      setMobileLibraryOpen(true);
                    } else {
                      setShowLeftRailDesktop(true);
                    }
                    return;
                  }
                  handleAddToReadingList({
                    title: selectedCitation.title,
                    authors: selectedCitation.authors,
                    year: selectedCitation.year,
                    venue: selectedCitation.venue,
                    citationCount: selectedCitation.citationCount,
                    arxivId: selectedCitation.arxivId,
                    url: selectedCitation.url,
                    sourceNote: activePaper
                      ? `Cited by ${activePaper.title.slice(0, 34)}… [${selectedCitation.number}]`
                      : undefined,
                  });
                }}
                className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: isInReadingList(selectedCitation.title, selectedCitation.arxivId)
                    ? "var(--accent-soft)"
                    : "var(--bg)",
                  borderColor: isInReadingList(selectedCitation.title, selectedCitation.arxivId)
                    ? "var(--accent)"
                    : "var(--border-strong)",
                  color: isInReadingList(selectedCitation.title, selectedCitation.arxivId)
                    ? "var(--accent-ink)"
                    : "var(--ink)",
                }}
              >
                {addingReadingItem ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isInReadingList(selectedCitation.title, selectedCitation.arxivId) ? (
                  <BookmarkCheck className="h-3.5 w-3.5" />
                ) : (
                  <Bookmark className="h-3.5 w-3.5" />
                )}
                {addingReadingItem
                  ? "Saving…"
                  : isInReadingList(selectedCitation.title, selectedCitation.arxivId)
                  ? "View in Reading List"
                  : "+ Reading List"}
              </button>

              <button
                type="button"
                onClick={() => {
                  handleTogglePinFromPaper({
                    sourceKey: `${activePaper?.id || "paper"}:ref:${selectedCitation.key}`,
                    kind: "excerpt",
                    title: `[${selectedCitation.number}] ${selectedCitation.title.slice(0, 48)}`,
                    content: selectedCitation.abstract || selectedCitation.rawText,
                    sectionLabel: `Reference [${selectedCitation.number}]`,
                  });
                  setSelectedCitationKey(null);
                }}
                className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer"
                style={{ borderColor: "var(--border-strong)", color: "var(--ink)" }}
              >
                <Pin className="h-3.5 w-3.5" />
                Pin to Board
              </button>

              {selectedCitation.arxivId && (
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedCitation.arxivId!;
                    setSelectedCitationKey(null);
                    handleIngest(id);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: "var(--warm-soft)", color: "var(--warm)" }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add to Library
                </button>
              )}

              {selectedCitation.url && (
                <a
                  href={selectedCitation.url}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex items-center gap-1 text-xs font-medium underline"
                  style={{ color: "var(--accent)" }}
                >
                  Open Paper
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Grounded Excerpt Explainer Drawer */}
      {explainState && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          style={{ backgroundColor: "rgba(20, 18, 15, 0.42)" }}
          onClick={() => setExplainState(null)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border p-5 space-y-3 shadow-xl max-h-[85vh] overflow-y-auto"
            style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="h-4 w-4" style={{ color: "var(--ai)" }} />
                <span>Grounded Explanation · {explainState.sectionLabel}</span>
              </div>
              <button
                type="button"
                aria-label="Close explanation"
                onClick={() => setExplainState(null)}
                className="p-1.5 rounded-lg cursor-pointer"
                style={{ backgroundColor: "var(--bg-subtle)" }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {explainState.imageUrl && (
              <div
                className="rounded-xl border p-2 flex justify-center"
                style={{ backgroundColor: "#faf8f4", borderColor: "var(--border)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    explainState.imageUrl.startsWith("data:")
                      ? explainState.imageUrl
                      : `/api/image?url=${encodeURIComponent(explainState.imageUrl)}`
                  }
                  alt={explainState.sectionLabel}
                  className="max-h-56 object-contain"
                />
              </div>
            )}

            <div
              className="rounded-xl border p-3 text-xs leading-relaxed font-reading-serif"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink-muted)",
              }}
            >
              “<RichMathText text={explainState.excerpt.slice(0, 420)} />
              {explainState.excerpt.length > 420 ? "…" : ""}”
            </div>

            {explainState.loading ? (
              <div className="flex items-center gap-2 py-4 text-xs" style={{ color: "var(--ink-muted)" }}>
                <Loader2 className="h-4 w-4 animate-spin" />
                Breaking down with saved Gemini key…
              </div>
            ) : explainState.error ? (
              <p className="text-xs" style={{ color: "var(--warn)" }}>
                {explainState.error}
              </p>
            ) : (
              <div className="space-y-2">
                <div className="text-xs sm:text-sm leading-relaxed">
                  <RichMathText text={explainState.answer || ""} markdown />
                </div>
                {explainState.modelUsed && (
                  <p className="text-[10px]" style={{ color: "var(--ink-soft)" }}>
                    {explainState.modelUsed} · Auto-saved to AI History
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Multimodal AI Compare Basket & Auto-Saved Insights History Drawer */}
      <AICompareDrawer
        topicId={activeTopicId}
        basket={compareBasket}
        history={topicHistory}
        hasAiKey={hasAiKey}
        onRemoveFromBasket={(key) =>
          setCompareBasket((prev) => prev.filter((item) => item.key !== key))
        }
        onClearBasket={() => setCompareBasket([])}
        onHistoryAdded={(entry) =>
          setDb((prev) => ({ ...prev, aiHistory: [entry, ...(prev.aiHistory || [])] }))
        }
        onToggleStarHistory={handleToggleStarHistory}
        onDeleteHistory={handleDeleteHistory}
        onPinInsight={handleAddNotePin}
        onJumpToSourceRef={handleJumpToHistorySource}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Floating Quick-Reset Scale Pill (only visible when zoomed out below 100%) */}
      {activeTabZoom < 0.99 && (
        <div
          className="fixed bottom-[64px] left-3 lg:bottom-4 lg:left-4 z-30 inline-flex items-center gap-1 rounded-full border px-2 py-1 shadow-md backdrop-blur-md"
          style={{
            backgroundColor: "color-mix(in srgb, var(--bg-elevated) 95%, transparent)",
            borderColor: "var(--accent)",
          }}
        >
          <button
            type="button"
            onClick={() => setZoomForTab(zoomTabKey, activeTabZoom - 0.1)}
            title="Zoom smaller"
            className="p-1 rounded-full cursor-pointer hover:opacity-75"
            style={{ color: "var(--ink-muted)" }}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => resetAllZooms()}
            title="Tap to reset all screens to 100%"
            className="px-1.5 text-[11px] font-mono-code font-semibold cursor-pointer"
            style={{ color: "var(--accent-ink)" }}
          >
            {Math.round(activeTabZoom * 100)}% · Reset
          </button>
          <button
            type="button"
            onClick={() => setZoomForTab(zoomTabKey, activeTabZoom + 0.1)}
            title="Zoom larger"
            className="p-1 rounded-full cursor-pointer hover:opacity-75"
            style={{ color: "var(--ink-muted)" }}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Settings & Saved API Key Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSettingsUpdated={setSettings}
        theme={theme}
        setTheme={setTheme}
        font={font}
        setFont={setFont}
        fontSize={fontSize}
        setFontSize={setFontSize}
        activeTabLabel={activeTabLabel}
        activeTabZoom={activeTabZoom}
        onChangeTabZoom={(z) => setZoomForTab(zoomTabKey, z)}
        onResetAllZooms={resetAllZooms}
        userEmail={userEmail}
        onWorkspaceImported={(nextDb) => {
          setDb(nextDb);
          if (nextDb.topics[0]) setActiveTopicId(nextDb.topics[0].id);
          setActivePaperId(nextDb.papers[0]?.id || null);
        }}
        onCopyResearchMarkdown={async () => {
          const activeTopic = db.topics.find((t) => t.id === activeTopicId);
          const lines: string[] = [
            `# PaperCompass Export — ${activeTopic?.name || "Workspace"}`,
            "",
          ];
          const allAnns = topicPapers.flatMap((p) =>
            (p.userNotes.annotations || []).map((a) => ({ paperTitle: p.title, ...a }))
          );
          if (allAnns.length > 0) {
            lines.push("## Saved Questions & Comments", "");
            allAnns.forEach((a) => {
              lines.push(
                `- ${a.kind === "question" ? (a.resolved ? "✅ [Resolved Q]" : "❓ [Question]") : "💬 [Note]"} **${a.paperTitle}** (${a.sectionLabel}): ${a.text}`
              );
            });
            lines.push("");
          }
          if (topicPins.length > 0) {
            lines.push("## Pinned Board Items", "");
            topicPins.forEach((pin) => {
              lines.push(`- **${pin.title}** (${pin.paperTitle}): ${pin.content.slice(0, 240)}`);
            });
            lines.push("");
          }
          try {
            await navigator.clipboard.writeText(lines.join("\n"));
          } catch {
            // ignore
          }
        }}
      />
    </div>
  );
}
