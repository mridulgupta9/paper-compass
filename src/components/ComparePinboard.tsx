"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  CornerUpRight,
  Crop,
  Download,
  FileText,
  GripHorizontal,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Maximize2,
  Move,
  Pin,
  Plus,
  RotateCcw,
  Sparkles,
  StickyNote,
  Table2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toCanvas } from "html-to-image";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CompareBasketItem, PaperRecord, PinItem } from "@/lib/types";
import { RichMathText } from "./RichMathText";

type PinLayoutPatch = Partial<
  Pick<PinItem, "x" | "y" | "width" | "height" | "zoom" | "zIndex" | "title" | "content">
>;

interface ComparePinboardProps {
  topicId: string;
  pins: PinItem[];
  papers: PaperRecord[];
  compareBasketKeys: Set<string>;
  onToggleCompareItem: (item: CompareBasketItem) => void;
  onAddNotePin: (title: string, content: string) => void;
  onAddSnapshotPin: (title: string, dataUrl: string) => void;
  onRemovePin: (pinId: string) => void;
  onReorderPins: (orderedIds: string[]) => void;
  onUpdatePinLayout: (pinId: string, patch: PinLayoutPatch, persist?: boolean) => void;
  onBatchUpdatePins: (updates: Array<{ id: string } & PinLayoutPatch>) => void;
  onJumpToSource: (pin: PinItem) => void;
}

const KIND_LABELS: Record<PinItem["kind"], string> = {
  excerpt: "Excerpt",
  figure: "Figure",
  table: "Table",
  equation: "Equation",
  note: "Note",
};

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export function ComparePinboard({
  pins,
  papers,
  compareBasketKeys,
  onToggleCompareItem,
  onAddNotePin,
  onAddSnapshotPin,
  onRemovePin,
  onReorderPins,
  onUpdatePinLayout,
  onBatchUpdatePins,
  onJumpToSource,
}: ComparePinboardProps) {
  const [boardMode, setBoardMode] = useState<"canvas" | "grid">("canvas");
  const [filterKind, setFilterKind] = useState<string>("all");
  const [filterPaper, setFilterPaper] = useState<string>("all");
  const [addingNote, setAddingNote] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");

  // Click-to-edit Pinboard card title or text/note content
  const [editingPin, setEditingPin] = useState<{
    pinId: string;
    field: "title" | "content";
    value: string;
  } | null>(null);

  // Freeform Canvas Spatial Zoom (35%–200%, supports two-finger pinch-zoom & Fit All!)
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const [canvasZoom, setCanvasZoom] = useState<number>(1);
  const canvasZoomRef = useRef<number>(1);
  canvasZoomRef.current = canvasZoom;

  useEffect(() => {
    try {
      const saved = localStorage.getItem("pc-canvas-zoom");
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0.35 && parsed <= 2) {
          setCanvasZoom(parsed);
          return;
        }
      }
      // On narrow phone screens with multiple pins, start gently zoomed out so cards are easy to see
      if (window.innerWidth < 640 && pins.length >= 2) {
        setCanvasZoom(0.65);
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateCanvasZoom = (next: number) => {
    const clamped = Number(clamp(next, 0.35, 2.0).toFixed(2));
    setCanvasZoom(clamped);
    try {
      localStorage.setItem("pc-canvas-zoom", String(clamped));
    } catch {
      // ignore
    }
  };

  // Freeform Canvas Crop-to-PNG Snapshot state
  const canvasInnerRef = useRef<HTMLDivElement | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);
  const [capturingCrop, setCapturingCrop] = useState(false);
  const [snapshotPreview, setSnapshotPreview] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [snapshotTitle, setSnapshotTitle] = useState("Comparison Snapshot");
  const [copiedImg, setCopiedImg] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);

  // Active pointer interaction (drag or resize) — works cleanly with both mouse and touchscreen!
  const activeGestureRef = useRef<{
    type: "drag" | "resize";
    pinId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    lastX: number;
    lastY: number;
    lastW: number;
    lastH: number;
  } | null>(null);

  const filtered = pins.filter((p) => {
    if (filterKind !== "all" && p.kind !== filterKind) return false;
    if (filterPaper !== "all" && p.paperId !== filterPaper) return false;
    return true;
  });

  const maxZ = pins.reduce((m, p) => Math.max(m, p.zIndex || 1), 1);

  const bringToFront = (pin: PinItem) => {
    if ((pin.zIndex || 1) >= maxZ) return;
    onUpdatePinLayout(pin.id, { zIndex: maxZ + 1 }, true);
  };

  const getPinGeom = (pin: PinItem, fallbackIdx: number) => {
    const col = fallbackIdx % 2;
    const row = Math.floor(fallbackIdx / 2);
    return {
      x: typeof pin.x === "number" ? pin.x : 18 + col * 420,
      y: typeof pin.y === "number" ? pin.y : 18 + row * 380,
      width: typeof pin.width === "number" ? pin.width : 390,
      height: typeof pin.height === "number" ? pin.height : 340,
      zoom: typeof pin.zoom === "number" ? pin.zoom : 1,
      zIndex: typeof pin.zIndex === "number" ? pin.zIndex : fallbackIdx + 1,
    };
  };

  const startDrag = (e: React.PointerEvent, pin: PinItem, idx: number) => {
    // Don't start drag when clicking a button or inline input inside header
    if ((e.target as HTMLElement).closest("button, input, textarea")) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const geom = getPinGeom(pin, idx);
    bringToFront(pin);
    activeGestureRef.current = {
      type: "drag",
      pinId: pin.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: geom.x,
      origY: geom.y,
      origW: geom.width,
      origH: geom.height,
      lastX: geom.x,
      lastY: geom.y,
      lastW: geom.width,
      lastH: geom.height,
    };
  };

  const startResize = (e: React.PointerEvent, pin: PinItem, idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const geom = getPinGeom(pin, idx);
    bringToFront(pin);
    activeGestureRef.current = {
      type: "resize",
      pinId: pin.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: geom.x,
      origY: geom.y,
      origW: geom.width,
      origH: geom.height,
      lastX: geom.x,
      lastY: geom.y,
      lastW: geom.width,
      lastH: geom.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const g = activeGestureRef.current;
    if (!g) return;
    const z = canvasZoomRef.current || 1;
    const dx = (e.clientX - g.startClientX) / z;
    const dy = (e.clientY - g.startClientY) / z;

    if (g.type === "drag") {
      const nx = Math.max(0, Math.round(g.origX + dx));
      const ny = Math.max(0, Math.round(g.origY + dy));
      g.lastX = nx;
      g.lastY = ny;
      onUpdatePinLayout(g.pinId, { x: nx, y: ny }, false);
    } else {
      const nw = clamp(Math.round(g.origW + dx), 250, 960);
      const nh = clamp(Math.round(g.origH + dy), 190, 920);
      g.lastW = nw;
      g.lastH = nh;
      onUpdatePinLayout(g.pinId, { width: nw, height: nh }, false);
    }
  };

  const handlePointerEnd = () => {
    const g = activeGestureRef.current;
    if (!g) return;
    activeGestureRef.current = null;
    if (g.type === "drag") {
      onUpdatePinLayout(g.pinId, { x: g.lastX, y: g.lastY }, true);
    } else {
      onUpdatePinLayout(g.pinId, { width: g.lastW, height: g.lastH }, true);
    }
  };

  const adjustZoom = (pin: PinItem, idx: number, delta: number) => {
    const geom = getPinGeom(pin, idx);
    const nextZoom = Number(clamp(geom.zoom + delta, 0.5, 2.5).toFixed(2));
    onUpdatePinLayout(pin.id, { zoom: nextZoom }, true);
  };

  const resetZoom = (pin: PinItem) => {
    onUpdatePinLayout(pin.id, { zoom: 1 }, true);
  };

  const handleAutoTile = () => {
    const updates = filtered.map((pin, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      return {
        id: pin.id,
        x: 20 + col * 430,
        y: 20 + row * 380,
        width: 405,
        height: 350,
        zoom: 1,
        zIndex: idx + 1,
      };
    });
    if (updates.length > 0) onBatchUpdatePins(updates);
  };

  const movePinOrder = (pinId: string, delta: -1 | 1) => {
    const idx = pins.findIndex((p) => p.id === pinId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= pins.length) return;
    const copy = [...pins];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onReorderPins(copy.map((p) => p.id));
  };

  const handleSaveNote = () => {
    if (!noteTitle.trim() && !noteBody.trim()) return;
    onAddNotePin(noteTitle.trim() || "Comparison Note", noteBody.trim());
    setNoteTitle("");
    setNoteBody("");
    setAddingNote(false);
  };

  // Pointer handlers for Drag-to-Crop Region Snapshot on the Free Canvas
  const getCanvasLocalPoint = (e: React.PointerEvent) => {
    const el = canvasInnerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const z = canvasZoomRef.current || 1;
    return {
      x: Math.max(0, Math.round((e.clientX - rect.left) / z)),
      y: Math.max(0, Math.round((e.clientY - rect.top) / z)),
    };
  };

  const handleCropPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const pt = getCanvasLocalPoint(e);
    cropStartRef.current = pt;
    setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
    setCropError(null);
  };

  const handleCropPointerMove = (e: React.PointerEvent) => {
    if (!cropStartRef.current) return;
    const pt = getCanvasLocalPoint(e);
    const start = cropStartRef.current;
    setCropRect({
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      w: Math.abs(pt.x - start.x),
      h: Math.abs(pt.y - start.y),
    });
  };

  const handleCropPointerUp = async () => {
    if (!cropStartRef.current) return;
    cropStartRef.current = null;
    const finalRect = cropRect;
    if (!finalRect || finalRect.w < 24 || finalRect.h < 24) {
      setCropRect(null);
      return;
    }

    const node = canvasInnerRef.current;
    if (!node) return;
    setCapturingCrop(true);
    setCropMode(false);
    setCropRect(null);

    try {
      // Wait 1 animation frame so crop overlay cleanly unmounts before rasterizing
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#f6f2ea";
      const ratio = 2;
      const fullCanvas = await toCanvas(node, {
        pixelRatio: ratio,
        width: canvasDimensions.w,
        height: canvasDimensions.h,
        style: {
          transform: "none",
          transformOrigin: "top left",
        },
        backgroundColor: bg,
        filter: (el) => !(el instanceof HTMLElement && el.dataset.cropOverlay === "true"),
      });

      const sx = Math.max(0, Math.round(finalRect.x * ratio));
      const sy = Math.max(0, Math.round(finalRect.y * ratio));
      const sw = Math.min(fullCanvas.width - sx, Math.round(finalRect.w * ratio));
      const sh = Math.min(fullCanvas.height - sy, Math.round(finalRect.h * ratio));

      if (sw <= 0 || sh <= 0) {
        throw new Error("Selected region was outside canvas bounds.");
      }

      const out = document.createElement("canvas");
      out.width = sw;
      out.height = sh;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable.");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, sw, sh);
      ctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

      const dataUrl = out.toDataURL("image/png");
      setSnapshotTitle("Comparison Snapshot");
      setSnapshotPreview({ dataUrl, width: finalRect.w, height: finalRect.h });
    } catch (err) {
      setCropError(err instanceof Error ? err.message : "Could not capture canvas crop.");
    } finally {
      setCapturingCrop(false);
    }
  };

  const handleDownloadSnapshot = () => {
    if (!snapshotPreview) return;
    const a = document.createElement("a");
    const slug = (snapshotTitle || "comparison-snapshot")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.href = snapshotPreview.dataUrl;
    a.download = `${slug || "comparison-snapshot"}.png`;
    a.click();
  };

  const handleCopySnapshot = async () => {
    if (!snapshotPreview) return;
    try {
      const res = await fetch(snapshotPreview.dataUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopiedImg(true);
      setTimeout(() => setCopiedImg(false), 1800);
    } catch {
      setCropError("Clipboard image copy not supported in this browser context — use Download PNG instead.");
    }
  };

  // Compute dynamic canvas bounds so dragged cards never get clipped
  const canvasDimensions = filtered.reduce(
    (acc, pin, idx) => {
      const g = getPinGeom(pin, idx);
      return {
        w: Math.max(acc.w, g.x + g.width + 80),
        h: Math.max(acc.h, g.y + g.height + 120),
      };
    },
    { w: 960, h: 680 }
  );

  const handleFitCanvas = () => {
    const scroller = canvasScrollRef.current;
    if (!scroller || filtered.length === 0) return;
    let maxRight = 420;
    let maxBottom = 380;
    filtered.forEach((pin, idx) => {
      const g = getPinGeom(pin, idx);
      maxRight = Math.max(maxRight, g.x + g.width + 24);
      maxBottom = Math.max(maxBottom, g.y + g.height + 24);
    });
    const vw = Math.max(240, scroller.clientWidth - 16);
    const vh = Math.max(240, scroller.clientHeight - 16);
    const fitScale = clamp(Math.min(vw / maxRight, vh / maxBottom), 0.35, 1.0);
    updateCanvasZoom(fitScale);
    requestAnimationFrame(() => {
      scroller.scrollTo({ left: 0, top: 0, behavior: "smooth" });
    });
  };

  // Native-feeling two-finger spatial pinch-zoom (35%–200%) directly on the Free Canvas!
  useEffect(() => {
    const scroller = canvasScrollRef.current;
    if (!scroller || boardMode !== "canvas") return;

    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let focalCanvasX = 0;
    let focalCanvasY = 0;
    let activePinch = false;

    const getTouchMetrics = (touches: TouchList) => {
      const t0 = touches[0];
      const t1 = touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const rect = scroller.getBoundingClientRect();
      const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
      const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
      return { dist, midX, midY };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2 && !cropMode) {
        const { dist, midX, midY } = getTouchMetrics(e.touches);
        if (dist < 10) return;
        activePinch = true;
        pinchStartDist = dist;
        pinchStartZoom = canvasZoomRef.current;
        focalCanvasX = (scroller.scrollLeft + midX) / pinchStartZoom;
        focalCanvasY = (scroller.scrollTop + midY) / pinchStartZoom;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!activePinch || e.touches.length !== 2) return;
      e.preventDefault();
      const { dist, midX, midY } = getTouchMetrics(e.touches);
      const nextZoom = Number(clamp(pinchStartZoom * (dist / pinchStartDist), 0.35, 2.0).toFixed(3));
      canvasZoomRef.current = nextZoom;
      setCanvasZoom(nextZoom);
      requestAnimationFrame(() => {
        scroller.scrollLeft = Math.max(0, focalCanvasX * nextZoom - midX);
        scroller.scrollTop = Math.max(0, focalCanvasY * nextZoom - midY);
      });
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (activePinch && e.touches.length < 2) {
        activePinch = false;
        updateCanvasZoom(canvasZoomRef.current);
      }
    };

    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [boardMode, cropMode]);

  const renderPinBody = (pin: PinItem, zoom: number) => {
    const mediaList =
      pin.imageUrls && pin.imageUrls.length > 0
        ? pin.imageUrls
        : pin.imageUrl
        ? [pin.imageUrl]
        : [];

    const hasMedia = mediaList.length > 0;
    const hasTable = Boolean(pin.tableHtml);

    return (
      <div className="space-y-2.5">
        {hasMedia && (
          <div
            className="rounded-xl border p-2 space-y-2"
            style={{
              backgroundColor: "#faf8f4",
              borderColor: "var(--border)",
              width: `${Math.round(zoom * 100)}%`,
              minWidth: `${Math.round(zoom * 100)}%`,
            }}
          >
            {mediaList.map((url, idx) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`${pin.id}-img-${idx}`}
                src={url.startsWith("data:") ? url : `/api/image?url=${encodeURIComponent(url)}`}
                alt={pin.title}
                draggable={false}
                className="w-full h-auto object-contain select-none block"
              />
            ))}
          </div>
        )}

        {hasTable && (
          <div
            className="origin-top-left inline-block min-w-full"
            style={{
              transform: zoom === 1 ? undefined : `scale(${zoom})`,
            }}
          >
            <div
              className="paper-table-wrap rounded-xl border p-2"
              style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              dangerouslySetInnerHTML={{ __html: pin.tableHtml! }}
            />
          </div>
        )}

        {(pin.content || (!hasMedia && !hasTable)) && (
          <div
            onClick={() =>
              setEditingPin({
                pinId: pin.id,
                field: "content",
                value: pin.content || "",
              })
            }
            title="Click to edit text or note"
            className={`whitespace-pre-wrap cursor-text rounded-lg transition-colors hover:opacity-85 ${
              hasMedia || hasTable
                ? "text-[11px] leading-relaxed"
                : pin.kind === "equation"
                ? "p-2.5 leading-relaxed"
                : "font-reading-serif leading-relaxed"
            }`}
            style={{
              ...(hasMedia || hasTable ? { color: "var(--ink-muted)" } : {}),
              ...(!hasMedia && !hasTable
                ? { fontSize: `${Math.round(13.5 * zoom * 10) / 10}px` }
                : {}),
              ...(pin.kind === "equation" && !hasMedia && !hasTable
                ? { backgroundColor: "var(--bg)" }
                : {}),
            }}
          >
            {pin.content ? (
              <RichMathText
                text={pin.content}
                displayEquation={pin.kind === "equation" && !hasMedia && !hasTable}
              />
            ) : (
              <span className="text-xs italic" style={{ color: "var(--ink-soft)" }}>
                Click to add notes…
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Header & Controls */}
      <div
        className="rounded-2xl border p-4 space-y-3"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Cross-Paper Compare Pinboard</h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--ink-muted)" }}>
              Drag cards anywhere by their top bar (mouse or touch), resize corners, and zoom each card independently to compare exact results.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-xl border p-0.5"
              style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
            >
              <button
                type="button"
                onClick={() => setBoardMode("canvas")}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: boardMode === "canvas" ? "var(--bg-elevated)" : "transparent",
                  color: boardMode === "canvas" ? "var(--ink)" : "var(--ink-muted)",
                }}
              >
                <Move className="h-3.5 w-3.5" />
                Free Canvas
              </button>
              <button
                type="button"
                onClick={() => setBoardMode("grid")}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: boardMode === "grid" ? "var(--bg-elevated)" : "transparent",
                  color: boardMode === "grid" ? "var(--ink)" : "var(--ink-muted)",
                }}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Grid
              </button>
            </div>

            {boardMode === "canvas" && filtered.length > 0 && (
              <>
                <div
                  className="inline-flex items-center rounded-xl border p-0.5"
                  style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                >
                  <button
                    type="button"
                    onClick={() => updateCanvasZoom(canvasZoom - 0.12)}
                    title="Zoom canvas out"
                    className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCanvasZoom(1)}
                    title="Reset canvas zoom to 100%"
                    className="px-1.5 py-0.5 text-[11px] font-mono-code font-medium cursor-pointer"
                    style={{ color: "var(--ink)" }}
                  >
                    {Math.round(canvasZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCanvasZoom(canvasZoom + 0.12)}
                    title="Zoom canvas in"
                    className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFitCanvas}
                    title="Fit all pinned cards on screen"
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer hover:opacity-80 ml-0.5"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <Maximize2 className="h-3 w-3" />
                    Fit All
                  </button>
                </div>

                <button
                  type="button"
                  disabled={capturingCrop}
                  onClick={() => {
                    setCropMode((v) => !v);
                    setCropRect(null);
                    setCropError(null);
                  }}
                  title="Drag a box over any part of the canvas to export or pin a cropped PNG"
                  className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer hover:opacity-85 disabled:opacity-50"
                  style={{
                    backgroundColor: cropMode ? "var(--warm)" : "var(--warm-soft)",
                    borderColor: "var(--warm)",
                    color: cropMode ? "#ffffff" : "var(--warm)",
                  }}
                >
                  {capturingCrop ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Crop className="h-3.5 w-3.5" />
                  )}
                  {capturingCrop ? "Capturing…" : cropMode ? "Cancel Crop" : "Crop Image"}
                </button>
                <button
                  type="button"
                  onClick={handleAutoTile}
                  title="Arrange cards neatly side-by-side and reset zoom"
                  className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer hover:opacity-80"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--border)",
                    color: "var(--ink-muted)",
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Auto-Tile
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setAddingNote((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Note
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(["all", "figure", "table", "excerpt", "equation", "note"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterKind(k)}
                className="rounded-full border px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer shrink-0"
                style={{
                  backgroundColor: filterKind === k ? "var(--warm-soft)" : "var(--bg)",
                  borderColor: filterKind === k ? "var(--warm)" : "var(--border)",
                  color: filterKind === k ? "var(--warm)" : "var(--ink-muted)",
                }}
              >
                {k === "all" ? `All (${pins.length})` : KIND_LABELS[k]}
              </button>
            ))}
          </div>

          {papers.length > 1 && (
            <select
              value={filterPaper}
              onChange={(e) => setFilterPaper(e.target.value)}
              className="rounded-lg border px-2.5 py-1 text-xs outline-none ml-auto max-w-[240px]"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            >
              <option value="all">All papers in board</option>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title.slice(0, 48)}…
                </option>
              ))}
            </select>
          )}
        </div>

        {cropMode && (
          <div
            className="rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2"
            style={{
              backgroundColor: "var(--warm-soft)",
              borderColor: "var(--warm)",
              color: "var(--warm)",
            }}
          >
            <span>
              <strong>Crop mode active:</strong> Drag across any region of the canvas below (mouse or touch) to create a crisp PNG snapshot.
            </span>
            <button
              type="button"
              onClick={() => {
                setCropMode(false);
                setCropRect(null);
              }}
              className="underline font-medium cursor-pointer shrink-0"
            >
              Done
            </button>
          </div>
        )}

        {cropError && (
          <p className="text-xs" style={{ color: "var(--warn)" }}>
            {cropError}
          </p>
        )}

        {addingNote && (
          <div
            className="rounded-xl border p-3 space-y-2"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Note title (e.g., ACDC Night vs SMIYC Comparison)"
              className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            />
            <textarea
              rows={3}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Jot your synthesis or hypothesis here…"
              className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none resize-y"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveNote}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: "var(--accent)" }}
              >
                Pin Note
              </button>
              <button
                type="button"
                onClick={() => setAddingNote(false)}
                className="rounded-lg border px-3 py-1.5 text-xs cursor-pointer"
                style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-8 text-center space-y-2"
          style={{ borderColor: "var(--border-strong)", backgroundColor: "var(--bg-elevated)" }}
        >
          <p className="text-sm font-medium">Your Compare Pinboard is empty</p>
          <p className="text-xs max-w-md mx-auto leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            While reading any paper, tap <strong>Pin Excerpt</strong> on any paragraph/equation or{" "}
            <strong>Pin to Board</strong> on any Figure/Table — then drag, resize, and zoom them right here side-by-side.
          </p>
        </div>
      ) : boardMode === "canvas" ? (
        /* Freeform Drag + Resize + Per-Card Zoom + Full Spatial Pinch-Zoom Canvas (Mouse & Touch) */
        <div
          ref={canvasScrollRef}
          data-canvas-pinch="true"
          className="rounded-2xl border overflow-auto relative"
          style={{
            borderColor: "var(--border)",
            backgroundColor: "var(--bg)",
            backgroundImage: "radial-gradient(var(--border-strong) 1px, transparent 1px)",
            backgroundSize: `${Math.max(10, Math.round(22 * canvasZoom))}px ${Math.max(10, Math.round(22 * canvasZoom))}px`,
            height: "76vh",
          }}
        >
          <div
            style={{
              width: Math.round(canvasDimensions.w * canvasZoom),
              height: Math.round(canvasDimensions.h * canvasZoom),
              position: "relative",
            }}
          >
            <div
              ref={canvasInnerRef}
              className="relative origin-top-left"
              style={{
                width: canvasDimensions.w,
                height: canvasDimensions.h,
                transform: canvasZoom === 1 ? undefined : `scale(${canvasZoom})`,
              }}
            >
            {cropMode && (
              <div
                data-crop-overlay="true"
                onPointerDown={handleCropPointerDown}
                onPointerMove={handleCropPointerMove}
                onPointerUp={handleCropPointerUp}
                onPointerCancel={() => {
                  cropStartRef.current = null;
                  setCropRect(null);
                }}
                className="absolute inset-0 cursor-crosshair touch-none select-none"
                style={{ zIndex: 9999, backgroundColor: "rgba(32, 30, 26, 0.14)" }}
              >
                {cropRect && cropRect.w > 4 && cropRect.h > 4 && (
                  <div
                    className="absolute border-2 border-dashed rounded-lg pointer-events-none"
                    style={{
                      left: cropRect.x,
                      top: cropRect.y,
                      width: cropRect.w,
                      height: cropRect.h,
                      borderColor: "var(--accent)",
                      backgroundColor: "rgba(71, 112, 92, 0.12)",
                    }}
                  >
                    <span
                      className="absolute -top-6 left-0 rounded px-1.5 py-0.5 text-[10px] font-mono-code text-white"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      {cropRect.w} × {cropRect.h} px
                    </span>
                  </div>
                )}
              </div>
            )}
            {filtered.map((pin, idx) => {
              const g = getPinGeom(pin, idx);
              return (
                <div
                  key={pin.id}
                  onPointerDown={() => bringToFront(pin)}
                  className="absolute rounded-2xl border flex flex-col shadow-md overflow-hidden"
                  style={{
                    left: g.x,
                    top: g.y,
                    width: g.width,
                    height: g.height,
                    zIndex: g.zIndex,
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-strong)",
                  }}
                >
                  {/* Draggable Header Bar (touch-none so touch drag never fights page scroll) */}
                  <div
                    onPointerDown={(e) => startDrag(e, pin, idx)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerEnd}
                    onPointerCancel={handlePointerEnd}
                    className="px-3 py-2 border-b flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
                    style={{
                      backgroundColor: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <GripHorizontal
                        className="h-4 w-4 shrink-0 opacity-60"
                        style={{ color: "var(--ink-muted)" }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          {pin.kind === "figure" && (
                            <ImageIcon className="h-3 w-3 shrink-0" style={{ color: "var(--accent)" }} />
                          )}
                          {pin.kind === "table" && (
                            <Table2 className="h-3 w-3 shrink-0" style={{ color: "var(--warm)" }} />
                          )}
                          {pin.kind === "note" && (
                            <StickyNote className="h-3 w-3 shrink-0" style={{ color: "var(--ai)" }} />
                          )}
                          {(pin.kind === "excerpt" || pin.kind === "equation") && (
                            <FileText className="h-3 w-3 shrink-0" style={{ color: "var(--ink-muted)" }} />
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingPin({ pinId: pin.id, field: "title", value: pin.title });
                            }}
                            title="Click to rename card"
                            className="text-xs font-semibold truncate text-left cursor-text hover:underline"
                          >
                            {pin.title}
                          </button>
                        </div>
                        <p className="text-[10px] truncate" style={{ color: "var(--ink-muted)" }}>
                          {pin.paperTitle}
                        </p>
                      </div>
                    </div>

                    {/* Per-Card AI Compare Toggle + Zoom + Remove Controls */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onToggleCompareItem({
                            key: pin.sourceKey || `pin:${pin.id}`,
                            paperId: pin.paperId,
                            paperTitle: pin.paperTitle,
                            kind: pin.kind,
                            title: pin.title,
                            content: pin.content,
                            imageUrl: pin.imageUrls?.[0] || pin.imageUrl,
                            tableHtml: pin.tableHtml,
                            sectionId: pin.sectionId,
                            paragraphId: pin.paragraphId,
                            sectionLabel: pin.sectionLabel,
                          })
                        }
                        title={
                          compareBasketKeys.has(pin.sourceKey || `pin:${pin.id}`)
                            ? "Remove from AI Compare Basket"
                            : "Add card to AI Compare Basket"
                        }
                        className="p-1 rounded-md hover:opacity-85 cursor-pointer"
                        style={{
                          backgroundColor: compareBasketKeys.has(pin.sourceKey || `pin:${pin.id}`)
                            ? "var(--ai)"
                            : "var(--bg-elevated)",
                          color: compareBasketKeys.has(pin.sourceKey || `pin:${pin.id}`)
                            ? "#ffffff"
                            : "var(--ai)",
                        }}
                      >
                        <Sparkles className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustZoom(pin, idx, -0.15)}
                        title="Zoom out this card"
                        className="p-1 rounded-md hover:opacity-75 cursor-pointer"
                        style={{ backgroundColor: "var(--bg-elevated)" }}
                      >
                        <ZoomOut className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => resetZoom(pin)}
                        title="Reset zoom to 100%"
                        className="px-1.5 py-0.5 rounded-md text-[10px] font-mono-code font-medium cursor-pointer"
                        style={{
                          backgroundColor: "var(--bg-elevated)",
                          color: "var(--ink-muted)",
                        }}
                      >
                        {Math.round(g.zoom * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustZoom(pin, idx, 0.15)}
                        title="Zoom in this card"
                        className="p-1 rounded-md hover:opacity-75 cursor-pointer"
                        style={{ backgroundColor: "var(--bg-elevated)" }}
                      >
                        <ZoomIn className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemovePin(pin.id)}
                        title="Unpin card"
                        className="p-1 rounded-md hover:opacity-75 cursor-pointer ml-0.5"
                        style={{ backgroundColor: "var(--bg-elevated)", color: "var(--warm)" }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* Scrollable + Zoomable Card Body (Ctrl+Wheel zooms too!) */}
                  <div
                    className="flex-1 overflow-auto p-3"
                    onWheel={(e) => {
                      if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        adjustZoom(pin, idx, e.deltaY < 0 ? 0.12 : -0.12);
                      }
                    }}
                  >
                    {renderPinBody(pin, g.zoom)}
                  </div>

                  {/* Footer + Corner Resize Grip */}
                  <div
                    className="px-3 py-1.5 border-t flex items-center justify-between text-[10px] shrink-0"
                    style={{ borderColor: "var(--border)", backgroundColor: "var(--bg-elevated)" }}
                  >
                    {pin.paperId !== "note-only" ? (
                      <button
                        type="button"
                        onClick={() => onJumpToSource(pin)}
                        className="inline-flex items-center gap-1 font-medium hover:underline cursor-pointer"
                        style={{ color: "var(--accent)" }}
                      >
                        Jump to {pin.sectionLabel || "source"}
                        <CornerUpRight className="h-3 w-3" />
                      </button>
                    ) : (
                      <span style={{ color: "var(--ink-soft)" }}>Note</span>
                    )}

                    {/* Bottom-right corner resize grip (Mouse + Touch) */}
                    <div
                      onPointerDown={(e) => startResize(e, pin, idx)}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerEnd}
                      onPointerCancel={handlePointerEnd}
                      title="Drag corner to resize card"
                      className="h-5 w-5 -mr-1.5 -mb-0.5 flex items-end justify-end cursor-nwse-resize touch-none select-none opacity-60 hover:opacity-100"
                    >
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path
                          d="M11 3L3 11M11 7L7 11"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      </svg>
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        </div>
      ) : (
        /* Clean Responsive Grid View (with independent zoom too!) */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filtered.map((pin, idx) => {
            const globalIdx = pins.findIndex((p) => p.id === pin.id);
            const g = getPinGeom(pin, idx);
            return (
              <div
                key={pin.id}
                className="rounded-2xl border p-4 flex flex-col gap-3 shadow-xs"
                style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingPin({ pinId: pin.id, field: "title", value: pin.title })
                      }
                      title="Click to rename card"
                      className="text-xs sm:text-sm font-semibold leading-snug truncate text-left cursor-text hover:underline block max-w-full"
                    >
                      {pin.title}
                    </button>
                    <p className="text-[11px] truncate" style={{ color: "var(--ink-muted)" }}>
                      {pin.paperTitle}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onToggleCompareItem({
                          key: pin.sourceKey || `pin:${pin.id}`,
                          paperId: pin.paperId,
                          paperTitle: pin.paperTitle,
                          kind: pin.kind,
                          title: pin.title,
                          content: pin.content,
                          imageUrl: pin.imageUrls?.[0] || pin.imageUrl,
                          tableHtml: pin.tableHtml,
                          sectionId: pin.sectionId,
                          paragraphId: pin.paragraphId,
                          sectionLabel: pin.sectionLabel,
                        })
                      }
                      title="Toggle in AI Compare Basket"
                      className="p-1 rounded-md cursor-pointer"
                      style={{
                        backgroundColor: compareBasketKeys.has(pin.sourceKey || `pin:${pin.id}`)
                          ? "var(--ai)"
                          : "var(--bg-subtle)",
                        color: compareBasketKeys.has(pin.sourceKey || `pin:${pin.id}`)
                          ? "#ffffff"
                          : "var(--ai)",
                      }}
                    >
                      <Sparkles className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustZoom(pin, idx, -0.15)}
                      className="p-1 rounded-md cursor-pointer"
                      style={{ backgroundColor: "var(--bg-subtle)" }}
                    >
                      <ZoomOut className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustZoom(pin, idx, 0.15)}
                      className="p-1 rounded-md cursor-pointer"
                      style={{ backgroundColor: "var(--bg-subtle)" }}
                    >
                      <ZoomIn className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={globalIdx <= 0}
                      onClick={() => movePinOrder(pin.id, -1)}
                      className="p-1 rounded-md disabled:opacity-30 cursor-pointer"
                      style={{ backgroundColor: "var(--bg-subtle)" }}
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={globalIdx >= pins.length - 1}
                      onClick={() => movePinOrder(pin.id, 1)}
                      className="p-1 rounded-md disabled:opacity-30 cursor-pointer"
                      style={{ backgroundColor: "var(--bg-subtle)" }}
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemovePin(pin.id)}
                      className="p-1 rounded-md cursor-pointer"
                      style={{ backgroundColor: "var(--bg-subtle)", color: "var(--warm)" }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="max-h-80 overflow-auto">{renderPinBody(pin, g.zoom)}</div>

                {pin.paperId !== "note-only" && (
                  <div
                    className="mt-auto pt-2 border-t flex items-center justify-between text-[11px]"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <span style={{ color: "var(--ink-soft)" }}>
                      {pin.sectionLabel || "Source paper"}
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpToSource(pin)}
                      className="inline-flex items-center gap-1 font-medium hover:underline cursor-pointer"
                      style={{ color: "var(--accent)" }}
                    >
                      Jump to source
                      <CornerUpRight className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Spacious Click-to-Edit Modal for Pinboard Card Title or Text/Note */}
      {editingPin &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.42)" }}
            onClick={() => setEditingPin(null)}
          >
            <div
              className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border p-5 space-y-3 shadow-xl"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {editingPin.field === "title" ? "Rename Pin Card" : "Edit Pinned Text / Note"}
                </h3>
                <button
                  type="button"
                  aria-label="Close pin editor"
                  onClick={() => setEditingPin(null)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {editingPin.field === "title" ? (
                <input
                  autoFocus
                  value={editingPin.value}
                  onChange={(e) => setEditingPin({ ...editingPin, value: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && editingPin.value.trim()) {
                      onUpdatePinLayout(editingPin.pinId, { title: editingPin.value.trim() }, true);
                      setEditingPin(null);
                    } else if (e.key === "Escape") {
                      setEditingPin(null);
                    }
                  }}
                  className="w-full rounded-xl border px-3.5 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--accent)",
                    color: "var(--ink)",
                  }}
                />
              ) : (
                <textarea
                  autoFocus
                  rows={6}
                  value={editingPin.value}
                  onChange={(e) => setEditingPin({ ...editingPin, value: e.target.value })}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      onUpdatePinLayout(editingPin.pinId, { content: editingPin.value.trim() }, true);
                      setEditingPin(null);
                    } else if (e.key === "Escape") {
                      setEditingPin(null);
                    }
                  }}
                  className="w-full rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed outline-none resize-y"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--accent)",
                    color: "var(--ink)",
                  }}
                />
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const val = editingPin.value.trim();
                    if (editingPin.field === "title" && val) {
                      onUpdatePinLayout(editingPin.pinId, { title: val }, true);
                    } else if (editingPin.field === "content") {
                      onUpdatePinLayout(editingPin.pinId, { content: val }, true);
                    }
                    setEditingPin(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Check className="h-3.5 w-3.5" />
                  Save
                </button>
                <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
                  {editingPin.field === "title" ? "Enter to save" : "Ctrl+Enter to save"} · Esc to close
                </span>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Cropped Snapshot Preview Modal */}
      {snapshotPreview &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.48)" }}
            onClick={() => setSnapshotPreview(null)}
          >
            <div
              className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-semibold">Cropped Canvas Image (2× Retina PNG)</h3>
                  <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {snapshotPreview.width * 2} × {snapshotPreview.height * 2} px — download for slides/notes or pin straight back onto your board.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close snapshot preview"
                  onClick={() => setSnapshotPreview(null)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                className="rounded-xl border p-3 flex justify-center overflow-auto max-h-[52vh]"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={snapshotPreview.dataUrl}
                  alt={snapshotTitle}
                  className="max-w-full h-auto rounded-lg shadow-xs"
                />
              </div>

              <input
                type="text"
                value={snapshotTitle}
                onChange={(e) => setSnapshotTitle(e.target.value)}
                placeholder="Snapshot label…"
                className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg)",
                  borderColor: "var(--border)",
                  color: "var(--ink)",
                }}
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadSnapshot}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white cursor-pointer hover:opacity-90"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download PNG
                </button>

                <button
                  type="button"
                  onClick={handleCopySnapshot}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium cursor-pointer hover:opacity-85"
                  style={{
                    backgroundColor: copiedImg ? "var(--accent-soft)" : "var(--bg)",
                    borderColor: copiedImg ? "var(--accent)" : "var(--border-strong)",
                    color: copiedImg ? "var(--accent-ink)" : "var(--ink)",
                  }}
                >
                  {copiedImg ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedImg ? "Copied!" : "Copy Image"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onAddSnapshotPin(snapshotTitle.trim() || "Comparison Snapshot", snapshotPreview.dataUrl);
                    setSnapshotPreview(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer hover:opacity-90"
                  style={{ backgroundColor: "var(--warm-soft)", color: "var(--warm)" }}
                >
                  <Pin className="h-3.5 w-3.5" />
                  Pin Snapshot to Board
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
