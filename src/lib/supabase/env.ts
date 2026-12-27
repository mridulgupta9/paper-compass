export interface SupabaseEnvCheck {
  url: string | null;
  anonKey: string | null;
  ready: boolean;
  urlRawPresent: boolean;
  keyRawPresent: boolean;
  urlIssue?: string;
}

function stripQuotesAndSpace(raw?: string): string {
  if (!raw) return "";
  return raw.trim().replace(/^["']+|["']+$/g, "").trim();
}

export function normalizeSupabaseUrl(raw?: string): { url: string | null; issue?: string } {
  let cleaned = stripQuotesAndSpace(raw);
  if (!cleaned) return { url: null, issue: "NEXT_PUBLIC_SUPABASE_URL is missing." };

  if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname === "supabase.com" && parsed.pathname.includes("/project/")) {
      const m = parsed.pathname.match(/\/project\/([a-z0-9]+)/i);
      if (m?.[1]) {
        return { url: `https://${m[1]}.supabase.co` };
      }
      return {
        url: null,
        issue:
          "NEXT_PUBLIC_SUPABASE_URL looks like the Supabase dashboard URL instead of https://<project-id>.supabase.co",
      };
    }
    // Always use bare origin (strips accidental /rest/v1, /auth/v1, trailing slash)
    return { url: parsed.origin };
  } catch {
    return {
      url: null,
      issue: "NEXT_PUBLIC_SUPABASE_URL is not a valid URL (expected https://<project-id>.supabase.co).",
    };
  }
}

export function getSupabaseEnv(): SupabaseEnvCheck {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const rawKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const key = stripQuotesAndSpace(rawKey) || null;
  const { url, issue } = normalizeSupabaseUrl(rawUrl);

  return {
    url,
    anonKey: key,
    ready: Boolean(url && key),
    urlRawPresent: Boolean(stripQuotesAndSpace(rawUrl)),
    keyRawPresent: Boolean(key),
    urlIssue: issue,
  };
}
