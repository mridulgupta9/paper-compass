import { AuthGate } from "@/components/AuthGate";
import { PaperCompassApp } from "@/components/PaperCompassApp";
import { getAppSettings, isSupabaseConfigured, readDatabase } from "@/lib/store";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { getSupabaseUserSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function SetupErrorCard({
  title,
  detail,
  checks,
}: {
  title: string;
  detail: string;
  checks?: Array<{ label: string; ok: boolean; note: string }>;
}) {
  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--bg)" }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border p-6 space-y-4 shadow-lg"
        style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--warn)" }}
      >
        <div className="space-y-1">
          <h1 className="text-lg font-semibold" style={{ color: "var(--warn)" }}>
            {title}
          </h1>
          <p className="text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            {detail}
          </p>
        </div>

        {checks && checks.length > 0 && (
          <div
            className="rounded-xl border p-3 space-y-2 text-xs"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          >
            {checks.map((c) => (
              <div key={c.label} className="flex items-start justify-between gap-2">
                <span className="font-mono-code font-medium">{c.label}</span>
                <span
                  className="text-right"
                  style={{ color: c.ok ? "var(--accent-ink)" : "var(--warn)" }}
                >
                  {c.ok ? "✓ OK" : `✗ ${c.note}`}
                </span>
              </div>
            ))}
          </div>
        )}

        <p className="text-[11px] leading-relaxed" style={{ color: "var(--ink-soft)" }}>
          After fixing in Vercel → Project Settings → Environment Variables (make sure{" "}
          <strong>Production</strong> is checked), go to <strong>Deployments → Redeploy</strong>.
        </p>
      </div>
    </div>
  );
}

export default async function HomePage() {
  const envCheck = getSupabaseEnv();
  const isVercel = Boolean(process.env.VERCEL);

  if (isVercel && !envCheck.ready) {
    return (
      <SetupErrorCard
        title="Cloud Configuration Needed"
        detail="PaperCompass is running on Vercel (read-only filesystem), so Supabase environment variables must be set for Production."
        checks={[
          {
            label: "NEXT_PUBLIC_SUPABASE_URL",
            ok: Boolean(envCheck.url),
            note: envCheck.urlIssue || "Missing in Production",
          },
          {
            label: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
            ok: envCheck.keyRawPresent,
            note: "Missing in Production",
          },
        ]}
      />
    );
  }

  let userEmail: string | undefined;

  try {
    if (isSupabaseConfigured()) {
      const session = await getSupabaseUserSession();
      if (!session?.user) {
        return <AuthGate />;
      }
      userEmail = session.user.email || undefined;
    }

    const [db, settings] = await Promise.all([readDatabase(), getAppSettings()]);
    return (
      <PaperCompassApp
        initialDb={db}
        initialSettings={settings}
        userEmail={userEmail}
      />
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return (
      <SetupErrorCard
        title="Workspace Startup Error"
        detail={`Server error while initializing your workspace: ${msg}`}
        checks={[
          {
            label: "NEXT_PUBLIC_SUPABASE_URL",
            ok: Boolean(envCheck.url),
            note: envCheck.urlIssue || "Missing",
          },
          {
            label: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
            ok: envCheck.keyRawPresent,
            note: "Missing",
          },
        ]}
      />
    );
  }
}
