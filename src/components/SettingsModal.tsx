"use client";

import {
  Check,
  Copy,
  Download,
  KeyRound,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Sunrise,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { AppDatabase, AppSettings } from "@/lib/types";

export type ReadingTheme = "paper" | "sepia" | "slate";
export type ReadingFont = "serif" | "sans";
export type ReadingSize = "sm" | "md" | "lg";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSettingsUpdated: (settings: AppSettings) => void;
  theme: ReadingTheme;
  setTheme: (t: ReadingTheme) => void;
  font: ReadingFont;
  setFont: (f: ReadingFont) => void;
  fontSize: ReadingSize;
  setFontSize: (s: ReadingSize) => void;
  activeTabLabel: string;
  activeTabZoom: number;
  onChangeTabZoom: (scale: number) => void;
  onResetAllZooms: () => void;
  userEmail?: string;
  onWorkspaceImported: (db: AppDatabase) => void;
  onCopyResearchMarkdown: () => Promise<void>;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  onSettingsUpdated,
  theme,
  setTheme,
  font,
  setFont,
  fontSize,
  setFontSize,
  activeTabLabel,
  activeTabZoom,
  onChangeTabZoom,
  onResetAllZooms,
  userEmail,
  onWorkspaceImported,
  onCopyResearchMarkdown,
}: SettingsModalProps) {
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(settings.preferredModel || "gemini-3.5-flash-lite");
  const [availableModels, setAvailableModels] = useState<Array<{ id: string; label: string }>>([
    { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Recommended · Fast)" },
    { id: "gemini-3.6-flash", label: "gemini-3.6-flash (Higher Reasoning)" },
  ]);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setModel(settings.preferredModel || "gemini-3.5-flash-lite");
    fetch("/api/models")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.models) && d.models.length > 0) {
          setAvailableModels(d.models);
        }
      })
      .catch(() => {});
  }, [open, settings.hasSavedUserKey, settings.hasServerKey, settings.preferredModel]);

  if (!open) return null;

  const handleSave = async (clearKey = false) => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: clearKey ? undefined : apiKey.trim() || undefined,
          clearKey,
          preferredModel: model,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save settings");
      onSettingsUpdated(data.settings);
      setApiKey("");
      setStatusMsg(clearKey ? "Saved key cleared." : "Saved cleanly (AES-256 encrypted).");
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      style={{ backgroundColor: "rgba(20, 18, 15, 0.45)" }}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border p-5 sm:p-6 shadow-xl max-h-[90vh] overflow-y-auto"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderColor: "var(--border)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-4 border-b" style={{ borderColor: "var(--border)" }}>
          <div>
            <h2 className="text-base font-semibold">Reading Comfort & Saved API Key</h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--ink-muted)" }}>
              Works 100% without a key. Add a free Gemini key once for grounded AI breakdowns.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{ backgroundColor: "var(--bg-subtle)" }}
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Eye-Care Appearance */}
        <div className="py-4 border-b space-y-4" style={{ borderColor: "var(--border)" }}>
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-muted)" }}>
              Eye-Comfort Theme
            </label>
            <div className="grid grid-cols-3 gap-2 mt-2">
              {(
                [
                  { id: "paper", label: "Warm Paper", icon: Sun, swatch: "#F6F2EA" },
                  { id: "sepia", label: "Sepia Dusk", icon: Sunrise, swatch: "#ECE4D4" },
                  { id: "slate", label: "Soft Slate", icon: Moon, swatch: "#191B1F" },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition-all cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--accent-soft)" : "var(--bg)",
                      borderColor: active ? "var(--accent)" : "var(--border)",
                      color: active ? "var(--accent-ink)" : "var(--ink)",
                    }}
                  >
                    <span
                      className="h-4 w-4 rounded-full border shrink-0"
                      style={{ backgroundColor: item.swatch, borderColor: "var(--border-strong)" }}
                    />
                    <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-muted)" }}>
                Reading Font
              </label>
              <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                {(["serif", "sans"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFont(f)}
                    className="rounded-lg border py-2 text-xs font-medium cursor-pointer"
                    style={{
                      backgroundColor: font === f ? "var(--accent-soft)" : "var(--bg)",
                      borderColor: font === f ? "var(--accent)" : "var(--border)",
                      color: font === f ? "var(--accent-ink)" : "var(--ink)",
                    }}
                  >
                    {f === "serif" ? "Editorial Serif" : "Clean Sans"}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-muted)" }}>
                Text Size
              </label>
              <div className="grid grid-cols-3 gap-1.5 mt-1.5">
                {(
                  [
                    { id: "sm", label: "S" },
                    { id: "md", label: "M" },
                    { id: "lg", label: "L" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setFontSize(s.id)}
                    className="rounded-lg border py-2 text-xs font-medium cursor-pointer"
                    style={{
                      backgroundColor: fontSize === s.id ? "var(--accent-soft)" : "var(--bg)",
                      borderColor: fontSize === s.id ? "var(--accent)" : "var(--border)",
                      color: fontSize === s.id ? "var(--accent-ink)" : "var(--ink)",
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Per-Tab Screen Scale / Pinch-Smaller Controls */}
          <div className="pt-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                className="text-xs font-semibold uppercase tracking-wide"
                style={{ color: "var(--ink-muted)" }}
              >
                Screen Scale · {activeTabLabel} ({Math.round(activeTabZoom * 100)}%)
              </label>
              <button
                type="button"
                onClick={onResetAllZooms}
                className="text-[11px] underline cursor-pointer"
                style={{ color: "var(--accent)" }}
              >
                Reset all screens
              </button>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {[0.6, 0.7, 0.8, 0.9, 1].map((z) => {
                const active = Math.abs(activeTabZoom - z) < 0.03;
                return (
                  <button
                    key={z}
                    type="button"
                    onClick={() => onChangeTabZoom(z)}
                    className="rounded-lg border py-1.5 text-xs font-mono-code font-medium cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--accent-soft)" : "var(--bg)",
                      borderColor: active ? "var(--accent)" : "var(--border)",
                      color: active ? "var(--accent-ink)" : "var(--ink)",
                    }}
                  >
                    {Math.round(z * 100)}%
                  </button>
                );
              })}
            </div>
            <p className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
              Tip: On phone, pinch your fingers together on any screen to zoom out smoothly (each tab remembers its own scale).
            </p>
          </div>
        </div>

        {/* Saved Google AI Studio Key */}
        <div className="py-4 space-y-3">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-muted)" }}>
              <KeyRound className="h-3.5 w-3.5" />
              Google AI Studio Key (Optional)
            </label>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: settings.hasSavedUserKey || settings.hasServerKey ? "var(--accent-soft)" : "var(--bg-subtle)",
                color: settings.hasSavedUserKey || settings.hasServerKey ? "var(--accent-ink)" : "var(--ink-muted)",
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              {settings.keyHint ? `Saved: ${settings.keyHint}` : "Zero-Key Mode"}
            </span>
          </div>

          <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            Save your free{" "}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="underline"
              style={{ color: "var(--accent)" }}
            >
              Google AI Studio key
            </a>{" "}
            once. It is stored AES-256 encrypted on the server so you never have to find it again on phone or laptop, and never touches your Antigravity quota.
          </p>

          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={settings.hasSavedUserKey ? "Paste a new key to replace saved key…" : "AIza..."}
            className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
            style={{
              backgroundColor: "var(--bg)",
              borderColor: "var(--border)",
              color: "var(--ink)",
            }}
          />

          <div className="flex items-center gap-2">
            <label className="text-xs shrink-0" style={{ color: "var(--ink-muted)" }}>
              Model:
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            >
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              {!availableModels.some((m) => m.id === model) && (
                <option value={model}>{model}</option>
              )}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--accent)" }}
              >
                <Check className="h-3.5 w-3.5" />
                {saving ? "Saving…" : "Save Key & Model"}
              </button>
              {settings.hasSavedUserKey && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave(true)}
                  className="inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium cursor-pointer hover:opacity-80"
                  style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>
            <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
              Storage: {settings.storageMode === "supabase" ? "Supabase Cloud" : "Local (.data)"}
            </span>
          </div>

          {statusMsg && (
            <p className="text-xs font-medium" style={{ color: "var(--accent)" }}>
              {statusMsg}
            </p>
          )}
        </div>

        {/* Workspace Backup / Cloud Migration & Account */}
        <div className="pt-4 border-t space-y-3" style={{ borderColor: "var(--border)" }}>
          <div className="flex items-center justify-between gap-2">
            <label
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: "var(--ink-muted)" }}
            >
              Backup, Migration & Antigravity Export
            </label>
            {userEmail && (
              <span className="text-[11px] truncate max-w-[180px]" style={{ color: "var(--ink-soft)" }}>
                {userEmail}
              </span>
            )}
          </div>

          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setImporting(true);
              setStatusMsg(null);
              try {
                const txt = await file.text();
                const res = await fetch("/api/workspace", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: txt,
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || "Import failed");
                if (data.db) onWorkspaceImported(data.db);
                setStatusMsg("Workspace imported cleanly!");
              } catch (err) {
                setStatusMsg(err instanceof Error ? err.message : "Could not import JSON");
              } finally {
                setImporting(false);
                if (importInputRef.current) importInputRef.current.value = "";
              }
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/workspace"
              download
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:opacity-85"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              Export Backup (.json)
            </a>

            <button
              type="button"
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer hover:opacity-85 disabled:opacity-50"
              style={{
                backgroundColor: "var(--bg)",
                borderColor: "var(--border)",
                color: "var(--ink)",
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              {importing ? "Importing…" : "Import Backup (.json)"}
            </button>

            <button
              type="button"
              onClick={async () => {
                await onCopyResearchMarkdown();
                setCopiedMd(true);
                setTimeout(() => setCopiedMd(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer hover:opacity-85"
              style={{
                backgroundColor: copiedMd ? "var(--accent-soft)" : "var(--bg)",
                borderColor: copiedMd ? "var(--accent)" : "var(--border)",
                color: copiedMd ? "var(--accent-ink)" : "var(--ink)",
              }}
            >
              {copiedMd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedMd ? "Copied!" : "Copy Q&A + Board (.md)"}
            </button>

            {userEmail && (
              <button
                type="button"
                onClick={async () => {
                  const supabase = createSupabaseBrowserClient();
                  await supabase.auth.signOut();
                  window.location.reload();
                }}
                className="ml-auto inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer hover:opacity-80"
                style={{ borderColor: "var(--border)", color: "var(--warm)" }}
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
          </div>
          <p className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
            Tip: Export locally and Import in your hosted Vercel app to carry over all papers, AI Guides, matrices, and reading lists in 1 click.
          </p>
        </div>
      </div>
    </div>
  );
}
