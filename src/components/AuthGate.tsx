"use client";

import { Compass, Loader2, Lock, Mail, Sparkles } from "lucide-react";
import { useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function AuthGate() {
  const [mode, setMode] = useState<"signin" | "signup" | "magic">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) return;
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const supabase = createSupabaseBrowserClient();

      if (mode === "magic") {
        const { error: err } = await supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (err) throw err;
        setMessage("Magic link sent! Open it from your inbox to sign in.");
      } else if (mode === "signup") {
        if (password.length < 6) {
          throw new Error("Password must be at least 6 characters.");
        }
        const { data, error: err } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (err) throw err;
        if (data.session) {
          window.location.reload();
        } else {
          setMessage("Account created! Check your email to confirm, then sign in.");
        }
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (err) throw err;
        window.location.reload();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--bg)" }}
    >
      <div
        className="w-full max-w-md rounded-2xl border p-6 sm:p-7 shadow-lg space-y-5"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border)" }}
      >
        <div className="space-y-2 text-center">
          <div
            className="h-12 w-12 rounded-2xl mx-auto flex items-center justify-center border"
            style={{ backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)" }}
          >
            <Compass className="h-6 w-6" style={{ color: "var(--accent-ink)" }} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight font-reading-serif">
            PaperCompass
          </h1>
          <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            Calm research paper reader, delete-only skimming, Variable Cheat Sheet & Cross-Paper Pinboard. Sign in to sync across your phone and laptop.
          </p>
        </div>

        <div
          className="grid grid-cols-3 rounded-xl border p-0.5 text-xs font-medium"
          style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
        >
          {(
            [
              { id: "signin", label: "Sign In" },
              { id: "signup", label: "Create Account" },
              { id: "magic", label: "Magic Link" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setMode(t.id);
                setError(null);
                setMessage(null);
              }}
              className="rounded-lg py-1.5 cursor-pointer transition-colors"
              style={{
                backgroundColor: mode === t.id ? "var(--bg-elevated)" : "transparent",
                color: mode === t.id ? "var(--ink)" : "var(--ink-muted)",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
              Email
            </label>
            <div className="relative">
              <Mail
                className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: "var(--ink-soft)" }}
              />
              <input
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border pl-9 pr-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: "var(--bg)",
                  borderColor: "var(--border)",
                  color: "var(--ink)",
                }}
              />
            </div>
          </div>

          {mode !== "magic" && (
            <div className="space-y-1">
              <label className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
                Password
              </label>
              <div className="relative">
                <Lock
                  className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: "var(--ink-soft)" }}
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "signup" ? "Choose a password (6+ chars)" : "Your password"}
                  className="w-full rounded-xl border pl-9 pr-3 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--border)",
                    color: "var(--ink)",
                  }}
                />
              </div>
            </div>
          )}

          {error && (
            <div
              className="rounded-xl border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--warn-soft)",
                borderColor: "var(--warn)",
                color: "var(--warn)",
              }}
            >
              {error}
            </div>
          )}

          {message && (
            <div
              className="rounded-xl border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--accent)",
                color: "var(--accent-ink)",
              }}
            >
              {message}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-medium text-white cursor-pointer hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {loading
              ? "Please wait…"
              : mode === "magic"
              ? "Send Magic Link"
              : mode === "signup"
              ? "Create Private Workspace"
              : "Sign In"}
          </button>
        </form>

        <p className="text-[11px] text-center leading-relaxed" style={{ color: "var(--ink-soft)" }}>
          Your papers, Q&A notes, uploaded PDFs, and optional AES-256 encrypted Gemini key are strictly private to your account.
        </p>
      </div>
    </div>
  );
}
