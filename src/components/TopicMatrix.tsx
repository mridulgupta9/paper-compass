"use client";

import {
  Check,
  Filter,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { GroundedMatrixField, MatrixColumnDef, MatrixTable, PaperRecord } from "@/lib/types";
import { ProofBadge } from "./ProofBadge";

interface TopicMatrixProps {
  topicId: string;
  tables: MatrixTable[];
  papers: PaperRecord[];
  hasAiKey: boolean;
  onTablesChanged: (updater: (prev: MatrixTable[]) => MatrixTable[]) => void;
  onOpenSettings: () => void;
  onSelectPaper: (paperId: string, paragraphId?: string) => void;
  onUpdatePaperNotes: (
    paperId: string,
    patch: { takeaway?: string; matrixOverrides?: Record<string, string> }
  ) => void;
}

const TABLE_PRESETS: Array<{
  id: string;
  label: string;
  name: string;
  description: string;
  columns: Array<{ label: string; hint?: string }>;
}> = [
  {
    id: "adaptation",
    label: "Domain / Test-Time Adaptation",
    name: "Domain & Test-Time Adaptation",
    description: "Compare adaptation strategy, weather/shift robustness, batch size, and forgetting fixes.",
    columns: [
      { label: "Backbone", hint: "encoder/architecture" },
      { label: "What Updates", hint: "BN/LN, prompts, LoRA, full weights" },
      { label: "Datasets", hint: "Cityscapes, ACDC, ImageNet-C" },
      { label: "Weather Shift?", hint: "rain, fog, snow, night handling" },
      { label: "Batch Size", hint: "online BS=1 vs batch" },
      { label: "Forgetting Fix", hint: "EMA, stochastic restore, subspace" },
    ],
  },
  {
    id: "openset",
    label: "Open-Set / Anomaly Detection",
    name: "Open-Set & Anomaly Detection",
    description: "Compare OOD scoring mechanism, outlier supervision, road anomaly benchmarks, and FP control.",
    columns: [
      { label: "Backbone / VFM", hint: "Mask2Former, DINOv2, CLIP" },
      { label: "OOD Mechanism", hint: "mask score, energy, contrastive" },
      { label: "Needs Outlier Data?", hint: "COCO outlier exposure vs zero-outlier" },
      { label: "Benchmarks", hint: "SMIYC, RoadAnomaly, Fishyscapes" },
      { label: "FP Control", hint: "how false positives are suppressed" },
      { label: "Main Failure / Gap", hint: "weather sensitivity, tiny obstacles" },
    ],
  },
  {
    id: "interp",
    label: "Interpretability / Diagnosis",
    name: "Interpretability & Failure Diagnosis",
    description: "Compare probing method, causal proof, discovered failure mode, and inference-time fixes.",
    columns: [
      { label: "Model Studied", hint: "DINOv2, CLIP, SAM 2, VLM" },
      { label: "Probing / Intervention", hint: "activation patching, SAE, linear probe" },
      { label: "Causal Proof?", hint: "interventional vs purely correlational" },
      { label: "Failure Mode Found", hint: "shortcut, hallucination, shift collapse" },
      { label: "Fix Proposed", hint: "training-free steering, gating, adapter" },
    ],
  },
  {
    id: "custom",
    label: "Custom Blank Table",
    name: "",
    description: "",
    columns: [
      { label: "Method / Core Idea" },
      { label: "Benchmarks" },
      { label: "Key Metrics" },
      { label: "Limitations" },
    ],
  },
];

export function TopicMatrix({
  topicId,
  tables,
  papers,
  hasAiKey,
  onTablesChanged,
  onOpenSettings,
  onSelectPaper,
  onUpdatePaperNotes,
}: TopicMatrixProps) {
  const [activeTableId, setActiveTableId] = useState<string>(tables[0]?.id || "");
  const [editingCell, setEditingCell] = useState<{
    paperId: string;
    paperTitle: string;
    field: string;
    fieldLabel: string;
    aiQuote?: string;
    isOverride: boolean;
  } | null>(null);
  const [draftValue, setDraftValue] = useState("");

  // Create new table UI
  const [creatingTable, setCreatingTable] = useState(false);
  const [newTableName, setNewTableName] = useState("");
  const [newTableDesc, setNewTableDesc] = useState("");
  const [newTableColsText, setNewTableColsText] = useState(
    "Method / Core Idea, Benchmarks, Key Metrics, Limitations"
  );
  const [savingTable, setSavingTable] = useState(false);

  // Direct click-to-edit state for table name, description, and column headers
  const [editingMeta, setEditingMeta] = useState<
    | { kind: "tableName" }
    | { kind: "tableDesc" }
    | { kind: "colLabel"; colId: string }
    | null
  >(null);
  const [metaDraft, setMetaDraft] = useState("");

  // Add column inline UI
  const [addingCol, setAddingCol] = useState(false);
  const [newColLabel, setNewColLabel] = useState("");
  const [newColHint, setNewColHint] = useState("");

  // Paper filter drawer for current category table
  const [showPaperFilter, setShowPaperFilter] = useState(false);

  // AI Auto-Fill state per (tableId:paperId)
  const [fillingRows, setFillingRows] = useState<string[]>([]);
  const [matrixError, setMatrixError] = useState<string | null>(null);

  useEffect(() => {
    if (tables.length > 0 && !tables.some((t) => t.id === activeTableId)) {
      setActiveTableId(tables[0].id);
    }
  }, [tables, activeTableId]);

  const activeTable = tables.find((t) => t.id === activeTableId) || tables[0];

  const visiblePapers = activeTable?.paperIds?.length
    ? papers.filter((p) => activeTable.paperIds!.includes(p.id))
    : papers;

  const missingRowCount = activeTable
    ? visiblePapers.filter(
        (p) => !activeTable.aiCells?.[p.id] || Object.keys(activeTable.aiCells[p.id]).length === 0
      ).length
    : 0;

  const anyFilling = fillingRows.length > 0;

  const applyPreset = (presetId: string) => {
    const preset = TABLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setNewTableName(preset.name);
    setNewTableDesc(preset.description);
    setNewTableColsText(preset.columns.map((c) => c.label).join(", "));
  };

  const handleCreateTable = async () => {
    if (!newTableName.trim()) return;
    const cols = newTableColsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((label) => ({ label }));
    if (cols.length === 0) return;

    setSavingTable(true);
    setMatrixError(null);
    try {
      const res = await fetch("/api/matrices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          topicId,
          name: newTableName.trim(),
          description: newTableDesc.trim(),
          columns: cols,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create table");
      const created = data.table as MatrixTable;
      onTablesChanged((prev) => [...prev, created]);
      setActiveTableId(created.id);
      setCreatingTable(false);
      setNewTableName("");
      setNewTableDesc("");
    } catch (e) {
      setMatrixError(e instanceof Error ? e.message : "Failed to create table");
    } finally {
      setSavingTable(false);
    }
  };

  const handleDeleteTable = async (tableId: string) => {
    if (tables.length <= 1) return;
    await fetch("/api/matrices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", tableId }),
    });
    onTablesChanged((prev) => prev.filter((t) => t.id !== tableId));
  };

  const handleAddColumn = async () => {
    if (!activeTable || !newColLabel.trim()) return;
    setMatrixError(null);
    const res = await fetch("/api/matrices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "addColumn",
        tableId: activeTable.id,
        label: newColLabel.trim(),
        hint: newColHint.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (res.ok && data.table) {
      onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
      setNewColLabel("");
      setNewColHint("");
      setAddingCol(false);
    }
  };

  const commitMetaEdit = async () => {
    if (!editingMeta || !activeTable) return;
    const target = editingMeta;
    const val = metaDraft.trim();
    setEditingMeta(null);

    if (target.kind === "tableName") {
      if (!val || val === activeTable.name) return;
      const res = await fetch("/api/matrices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "renameTable", tableId: activeTable.id, name: val }),
      });
      const data = await res.json();
      if (res.ok && data.table) {
        onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
      }
      return;
    }

    if (target.kind === "tableDesc") {
      const res = await fetch("/api/matrices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "renameTable", tableId: activeTable.id, description: val }),
      });
      const data = await res.json();
      if (res.ok && data.table) {
        onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
      }
      return;
    }

    if (target.kind === "colLabel") {
      if (!val) return;
      const res = await fetch("/api/matrices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "renameColumn",
          tableId: activeTable.id,
          colId: target.colId,
          label: val,
        }),
      });
      const data = await res.json();
      if (res.ok && data.table) {
        onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
      }
    }
  };

  const handleRemoveColumn = async (colId: string) => {
    if (!activeTable || activeTable.columns.length <= 1) return;
    const res = await fetch("/api/matrices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "removeColumn",
        tableId: activeTable.id,
        colId,
      }),
    });
    const data = await res.json();
    if (res.ok && data.table) {
      onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
    }
  };

  const handleTogglePaperInTable = async (paperId: string) => {
    if (!activeTable) return;
    const currentSet = new Set(
      activeTable.paperIds && activeTable.paperIds.length > 0
        ? activeTable.paperIds
        : papers.map((p) => p.id)
    );
    if (currentSet.has(paperId)) {
      if (currentSet.size <= 1) return; // keep at least 1 paper visible
      currentSet.delete(paperId);
    } else {
      currentSet.add(paperId);
    }
    const nextIds =
      currentSet.size === papers.length ? [] : Array.from(currentSet);
    const res = await fetch("/api/matrices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "setPapers",
        tableId: activeTable.id,
        paperIds: nextIds,
      }),
    });
    const data = await res.json();
    if (res.ok && data.table) {
      onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
    }
  };

  const handleShowAllPapers = async () => {
    if (!activeTable) return;
    const res = await fetch("/api/matrices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "setPapers",
        tableId: activeTable.id,
        paperIds: [],
      }),
    });
    const data = await res.json();
    if (res.ok && data.table) {
      onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
    }
  };

  const handleAutoFillRow = async (paperId: string) => {
    if (!activeTable) return;
    const key = `${activeTable.id}:${paperId}`;
    setFillingRows((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setMatrixError(null);
    try {
      const res = await fetch("/api/matrices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "autoFill",
          tableId: activeTable.id,
          paperId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Auto-fill failed");
      if (data.table) {
        onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
      }
    } catch (e) {
      setMatrixError(e instanceof Error ? e.message : "Could not auto-fill row");
    } finally {
      setFillingRows((prev) => prev.filter((k) => k !== key));
    }
  };

  const handleAutoFillTable = async () => {
    if (!activeTable) return;
    const missing = visiblePapers.filter(
      (p) => !activeTable.aiCells?.[p.id] || Object.keys(activeTable.aiCells[p.id]).length === 0
    );
    const list = missing.length > 0 ? missing : visiblePapers;
    for (const p of list) {
      await handleAutoFillRow(p.id);
    }
  };

  const getCell = (
    paper: PaperRecord,
    col: MatrixColumnDef
  ): { value: string; aiField?: GroundedMatrixField; isOverride: boolean } => {
    const manual = activeTable?.manualCells?.[paper.id]?.[col.id];
    if (manual !== undefined && manual !== "") {
      return { value: manual, isOverride: true };
    }
    const aiField = activeTable?.aiCells?.[paper.id]?.[col.id];
    if (aiField?.value) {
      return { value: aiField.value, aiField, isOverride: false };
    }
    if (
      /dataset|benchmark/i.test(col.label) &&
      paper.benchmarksDetected.length > 0
    ) {
      return { value: paper.benchmarksDetected.join(", "), isOverride: false };
    }
    return { value: "—", isOverride: false };
  };

  const startEdit = (
    paper: PaperRecord,
    field: string,
    fieldLabel: string,
    currentValue: string,
    aiQuote?: string,
    isOverride = false
  ) => {
    setEditingCell({
      paperId: paper.id,
      paperTitle: paper.title,
      field,
      fieldLabel,
      aiQuote,
      isOverride,
    });
    setDraftValue(currentValue === "—" ? "" : currentValue);
  };

  const commitEdit = async (overrideVal?: string) => {
    if (!editingCell || !activeTable) return;
    const { paperId, field } = editingCell;
    const val = (overrideVal !== undefined ? overrideVal : draftValue).trim();
    setEditingCell(null);

    if (field === "takeaway") {
      onUpdatePaperNotes(paperId, { takeaway: val });
      return;
    }

    const res = await fetch("/api/matrices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "setCell",
        tableId: activeTable.id,
        paperId,
        colId: field,
        value: val,
      }),
    });
    const data = await res.json();
    if (res.ok && data.table) {
      onTablesChanged((prev) => prev.map((t) => (t.id === activeTable.id ? data.table : t)));
    }
  };

  return (
    <div className="space-y-4">
      {/* Category Table Switcher Strip */}
      <div
        className="rounded-2xl border p-4 space-y-3"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {tables.map((tbl) => {
              const active = tbl.id === activeTable?.id;
              return (
                <button
                  key={tbl.id}
                  type="button"
                  onClick={() => setActiveTableId(tbl.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer shrink-0 transition-colors"
                  style={{
                    backgroundColor: active ? "var(--accent-soft)" : "var(--bg)",
                    borderColor: active ? "var(--accent)" : "var(--border)",
                    color: active ? "var(--accent-ink)" : "var(--ink-muted)",
                  }}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span>{tbl.name}</span>
                  <span
                    className="rounded-full px-1.5 py-0.2 text-[10px]"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-soft)" }}
                  >
                    {tbl.columns.length} cols
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setCreatingTable((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-dashed px-3 py-1.5 text-xs font-medium cursor-pointer shrink-0 hover:opacity-85"
              style={{
                borderColor: "var(--border-strong)",
                color: "var(--warm)",
                backgroundColor: creatingTable ? "var(--warm-soft)" : "transparent",
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Category Table
            </button>
          </div>
        </div>

        {/* Inline New Category Table Builder */}
        {creatingTable && (
          <div
            className="rounded-xl border p-3.5 space-y-3"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border-strong)" }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Create Custom Comparison Table</span>
              <button
                type="button"
                onClick={() => setCreatingTable(false)}
                className="p-1 rounded cursor-pointer"
                style={{ color: "var(--ink-muted)" }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                Presets:
              </span>
              {TABLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className="rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer hover:opacity-80"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border)",
                    color: "var(--ink)",
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={newTableName}
                onChange={(e) => setNewTableName(e.target.value)}
                placeholder="Category / table name (e.g., Open-Set Detection)"
                className="rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border)",
                  color: "var(--ink)",
                }}
              />
              <input
                type="text"
                value={newTableDesc}
                onChange={(e) => setNewTableDesc(e.target.value)}
                placeholder="Short description (optional)"
                className="rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border)",
                  color: "var(--ink)",
                }}
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                Columns (comma-separated — AI will extract each column with a verified Proof quote):
              </label>
              <input
                type="text"
                value={newTableColsText}
                onChange={(e) => setNewTableColsText(e.target.value)}
                placeholder="Backbone, OOD Score, Outlier Data?, Benchmarks, Failure Mode"
                className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border)",
                  color: "var(--ink)",
                }}
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingTable || !newTableName.trim()}
                onClick={handleCreateTable}
                className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {savingTable ? "Creating…" : "Create Table"}
              </button>
              <button
                type="button"
                onClick={() => setCreatingTable(false)}
                className="rounded-xl border px-3 py-1.5 text-xs cursor-pointer"
                style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Active Table Header + Controls */}
        {activeTable && (
          <div className="flex flex-wrap items-start justify-between gap-3 pt-1 border-t" style={{ borderColor: "var(--border)" }}>
            <div className="space-y-0.5 flex-1 min-w-[220px]">
              {editingMeta?.kind === "tableName" ? (
                <input
                  autoFocus
                  value={metaDraft}
                  onChange={(e) => setMetaDraft(e.target.value)}
                  onBlur={commitMetaEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitMetaEdit();
                    if (e.key === "Escape") setEditingMeta(null);
                  }}
                  className="text-base font-semibold rounded-lg border px-2 py-0.5 w-full max-w-md outline-none"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--accent)",
                    color: "var(--ink)",
                  }}
                />
              ) : (
                <h2
                  onClick={() => {
                    setEditingMeta({ kind: "tableName" });
                    setMetaDraft(activeTable.name);
                  }}
                  title="Click to rename table"
                  className="text-base font-semibold cursor-text hover:opacity-80 inline-block"
                >
                  {activeTable.name}
                </h2>
              )}

              {editingMeta?.kind === "tableDesc" ? (
                <input
                  autoFocus
                  value={metaDraft}
                  onChange={(e) => setMetaDraft(e.target.value)}
                  onBlur={commitMetaEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitMetaEdit();
                    if (e.key === "Escape") setEditingMeta(null);
                  }}
                  placeholder="Describe what this category table compares…"
                  className="text-xs rounded-lg border px-2 py-1 w-full max-w-xl outline-none block"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--accent)",
                    color: "var(--ink)",
                  }}
                />
              ) : (
                <p
                  onClick={() => {
                    setEditingMeta({ kind: "tableDesc" });
                    setMetaDraft(activeTable.description || "");
                  }}
                  title="Click to edit description"
                  className="text-xs leading-relaxed cursor-text hover:opacity-80"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {activeTable.description ||
                    "Click to add a description — or click any header or cell to edit directly."}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowPaperFilter((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: showPaperFilter || activeTable.paperIds?.length ? "var(--warm-soft)" : "var(--bg)",
                  borderColor: showPaperFilter || activeTable.paperIds?.length ? "var(--warm)" : "var(--border)",
                  color: showPaperFilter || activeTable.paperIds?.length ? "var(--warm)" : "var(--ink-muted)",
                }}
              >
                <Filter className="h-3.5 w-3.5" />
                {activeTable.paperIds?.length
                  ? `${visiblePapers.length}/${papers.length} Papers`
                  : `All ${papers.length} Papers`}
              </button>

              <button
                type="button"
                onClick={() => setAddingCol((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: addingCol ? "var(--accent-soft)" : "var(--bg)",
                  borderColor: addingCol ? "var(--accent)" : "var(--border)",
                  color: addingCol ? "var(--accent-ink)" : "var(--ink)",
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Column
              </button>

              {hasAiKey ? (
                missingRowCount > 0 && (
                  <button
                    type="button"
                    disabled={anyFilling || visiblePapers.length === 0}
                    onClick={handleAutoFillTable}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white cursor-pointer hover:opacity-90 disabled:opacity-50"
                    style={{ backgroundColor: "var(--ai)" }}
                  >
                    {anyFilling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {anyFilling
                      ? "Extracting…"
                      : `Auto-Fill ${missingRowCount} Empty`}
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: "var(--ai-soft)",
                    borderColor: "var(--ai)",
                    color: "var(--ai)",
                  }}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Add Free Key
                </button>
              )}

              {tables.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleDeleteTable(activeTable.id)}
                  title="Delete this category table"
                  className="p-1.5 rounded-xl border cursor-pointer hover:opacity-80"
                  style={{ borderColor: "var(--border)", color: "var(--warm)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Inline Add Column Form */}
        {addingCol && activeTable && (
          <div
            className="rounded-xl border p-3 flex flex-wrap items-center gap-2"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            <input
              autoFocus
              type="text"
              value={newColLabel}
              onChange={(e) => setNewColLabel(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddColumn()}
              placeholder="Column name (e.g., Waymo Relevance)"
              className="flex-1 min-w-[180px] rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            />
            <input
              type="text"
              value={newColHint}
              onChange={(e) => setNewColHint(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddColumn()}
              placeholder="Optional AI extraction hint (e.g., runtime ms / VRAM)"
              className="flex-1 min-w-[200px] rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            />
            <button
              type="button"
              onClick={handleAddColumn}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Add
            </button>
          </div>
        )}

        {/* Per-Table Paper Category Filter */}
        {showPaperFilter && activeTable && papers.length > 0 && (
          <div
            className="rounded-xl border p-3 space-y-2"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">Choose which papers belong to “{activeTable.name}”:</span>
              <button
                type="button"
                onClick={handleShowAllPapers}
                className="underline cursor-pointer"
                style={{ color: "var(--accent)" }}
              >
                Show all papers
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {papers.map((p) => {
                const included =
                  !activeTable.paperIds?.length || activeTable.paperIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleTogglePaperInTable(p.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs cursor-pointer"
                    style={{
                      backgroundColor: included ? "var(--accent-soft)" : "var(--bg-elevated)",
                      borderColor: included ? "var(--accent)" : "var(--border)",
                      color: included ? "var(--accent-ink)" : "var(--ink-muted)",
                    }}
                  >
                    <Check className={`h-3 w-3 ${included ? "opacity-100" : "opacity-20"}`} />
                    <span className="max-w-[240px] truncate">{p.title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {matrixError && (
        <div
          className="rounded-xl border px-4 py-2.5 text-xs"
          style={{
            backgroundColor: "var(--warn-soft)",
            borderColor: "var(--warn)",
            color: "var(--warn)",
          }}
        >
          {matrixError}
        </div>
      )}

      {/* Table Body */}
      {!activeTable || visiblePapers.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-8 text-center text-xs"
          style={{ borderColor: "var(--border-strong)", color: "var(--ink-muted)" }}
        >
          Ingest papers into this topic board to compare them side-by-side here.
        </div>
      ) : (
        <div
          className="rounded-2xl border overflow-x-auto"
          style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
        >
          <table className="w-full text-left border-collapse min-w-[860px]">
            <thead>
              <tr style={{ backgroundColor: "var(--bg-subtle)" }}>
                <th className="p-3 text-xs font-semibold border-b w-60" style={{ borderColor: "var(--border)" }}>
                  Paper
                </th>
                {activeTable.columns.map((col) => (
                  <th
                    key={col.id}
                    className="p-3 text-xs font-semibold border-b group"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      {editingMeta?.kind === "colLabel" && editingMeta.colId === col.id ? (
                        <input
                          autoFocus
                          value={metaDraft}
                          onChange={(e) => setMetaDraft(e.target.value)}
                          onBlur={commitMetaEdit}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitMetaEdit();
                            if (e.key === "Escape") setEditingMeta(null);
                          }}
                          className="rounded border px-1.5 py-0.5 text-xs font-semibold w-full min-w-[90px] outline-none"
                          style={{
                            backgroundColor: "var(--bg)",
                            borderColor: "var(--accent)",
                            color: "var(--ink)",
                          }}
                        />
                      ) : (
                        <span
                          onClick={() => {
                            setEditingMeta({ kind: "colLabel", colId: col.id });
                            setMetaDraft(col.label);
                          }}
                          title={col.hint ? `${col.hint} · Click to rename` : "Click to rename column"}
                          className="cursor-text hover:opacity-75"
                        >
                          {col.label}
                        </span>
                      )}
                      {activeTable.columns.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveColumn(col.id)}
                          title={`Remove "${col.label}" column`}
                          className="opacity-20 group-hover:opacity-80 hover:opacity-100 p-0.5 rounded cursor-pointer"
                          style={{ color: "var(--warm)" }}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </th>
                ))}
                <th className="p-3 text-xs font-semibold border-b w-52" style={{ borderColor: "var(--border)" }}>
                  Your Takeaway
                </th>
              </tr>
            </thead>
            <tbody>
              {visiblePapers.map((paper) => {
                const rowKey = `${activeTable.id}:${paper.id}`;
                const isRowFilling = fillingRows.includes(rowKey);
                const hasRowAi =
                  Boolean(activeTable.aiCells?.[paper.id]) &&
                  Object.keys(activeTable.aiCells[paper.id]).length > 0;

                return (
                  <tr
                    key={paper.id}
                    className="border-b align-top transition-colors"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <td className="p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectPaper(paper.id)}
                            className="text-xs font-semibold text-left leading-snug hover:underline cursor-pointer"
                            style={{ color: "var(--accent-ink)" }}
                          >
                            {paper.title}
                          </button>
                          <p className="text-[11px] mt-0.5" style={{ color: "var(--ink-soft)" }}>
                            {paper.year}
                            {paper.venue ? ` · ${paper.venue}` : ""}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={isRowFilling}
                          onClick={() => (hasAiKey ? handleAutoFillRow(paper.id) : onOpenSettings())}
                          title={
                            !hasAiKey
                              ? "Save a free Gemini key in Settings to auto-fill this row"
                              : hasRowAi
                              ? "Refresh this row with AI"
                              : "Auto-fill this row with AI"
                          }
                          aria-label={hasRowAi ? "Refresh row with AI" : "Auto-fill row with AI"}
                          className="p-1.5 rounded-lg border cursor-pointer hover:opacity-85 disabled:opacity-50 shrink-0"
                          style={{
                            backgroundColor: hasRowAi ? "var(--bg)" : "var(--ai-soft)",
                            borderColor: hasRowAi ? "var(--border)" : "var(--ai)",
                            color: hasRowAi ? "var(--ink-muted)" : "var(--ai)",
                          }}
                        >
                          {isRowFilling ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : hasRowAi ? (
                            <RefreshCw className="h-3.5 w-3.5" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </td>

                    {activeTable.columns.map((col) => {
                      const cell = getCell(paper, col);

                      return (
                        <td key={col.id} className="p-3 text-xs">
                          <div className="space-y-1.5 group">
                            <div className="flex items-start justify-between gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  startEdit(
                                    paper,
                                    col.id,
                                    col.label,
                                    cell.value,
                                    cell.aiField?.quote,
                                    cell.isOverride
                                  )
                                }
                                className="text-left leading-relaxed hover:opacity-80 cursor-pointer flex-1"
                              >
                                {cell.value}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  startEdit(
                                    paper,
                                    col.id,
                                    col.label,
                                    cell.value,
                                    cell.aiField?.quote,
                                    cell.isOverride
                                  )
                                }
                                className="opacity-35 sm:opacity-0 sm:group-hover:opacity-100 p-0.5 cursor-pointer shrink-0"
                                title="Edit cell"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            </div>
                            {cell.isOverride && (
                              <span
                                className="inline-block rounded-full px-1.5 py-0.5 text-[10px]"
                                style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-soft)" }}
                              >
                                Edited
                              </span>
                            )}
                            {!cell.isOverride && cell.aiField?.verified && (
                              <ProofBadge
                                verified={cell.aiField.verified}
                                sectionId={cell.aiField.sectionId}
                                paragraphId={cell.aiField.paragraphId}
                                quote={cell.aiField.quote}
                                onJump={(_, pid) => onSelectPaper(paper.id, pid)}
                              />
                            )}
                          </div>
                        </td>
                      );
                    })}

                    {/* User 1-line Takeaway */}
                    <td className="p-3 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          startEdit(
                            paper,
                            "takeaway",
                            "Your Takeaway",
                            paper.userNotes.takeaway || "",
                            undefined,
                            false
                          )
                        }
                        className="text-left w-full text-xs leading-relaxed cursor-pointer hover:opacity-80"
                        style={{
                          color: paper.userNotes.takeaway ? "var(--ink)" : "var(--ink-soft)",
                        }}
                      >
                        {paper.userNotes.takeaway || "Tap to add your takeaway…"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Spacious Cell Editor Modal (no more cramped 1-word table inputs!) */}
      {editingCell &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            style={{ backgroundColor: "rgba(20, 18, 15, 0.42)" }}
            onClick={() => setEditingCell(null)}
          >
            <div
              className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border p-5 space-y-3 shadow-xl"
              style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--accent)" }}>
                    {editingCell.fieldLabel}
                  </p>
                  <h3 className="text-xs sm:text-sm font-semibold truncate mt-0.5">
                    {editingCell.paperTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close cell editor"
                  onClick={() => setEditingCell(null)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <textarea
                autoFocus
                rows={4}
                value={draftValue}
                onChange={(e) => setDraftValue(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    commitEdit();
                  } else if (e.key === "Escape") {
                    setEditingCell(null);
                  }
                }}
                placeholder={`Enter ${editingCell.fieldLabel.toLowerCase()}…`}
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed outline-none resize-y"
                style={{
                  backgroundColor: "var(--bg)",
                  borderColor: "var(--accent)",
                  color: "var(--ink)",
                }}
              />

              {editingCell.aiQuote && (
                <div
                  className="rounded-xl border p-2.5 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--border)",
                    color: "var(--ink-muted)",
                  }}
                >
                  <span className="font-semibold">Paper quote: </span>“{editingCell.aiQuote}”
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => commitEdit()}
                    className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white cursor-pointer"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Save
                  </button>
                  {editingCell.isOverride && editingCell.field !== "takeaway" && (
                    <button
                      type="button"
                      onClick={() => commitEdit("")}
                      className="rounded-xl border px-3 py-2 text-xs cursor-pointer"
                      style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
                    >
                      Revert to AI
                    </button>
                  )}
                </div>
                <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
                  Ctrl+Enter to save · Esc to close
                </span>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
