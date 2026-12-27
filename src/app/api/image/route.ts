import { NextResponse } from "next/server";

const ALLOWED_HOSTS = new Set(["arxiv.org", "ar5iv.labs.arxiv.org", "export.arxiv.org"]);

function sanitizeArxivImageUrl(raw: string): string {
  // Self-heal any legacy duplicated version segment like /html/2203.13591/2203.13591v1/fig.png
  return raw.replace(/\/html\/([0-9]{4}\.[0-9]{4,5})\/\1(v\d+)\//i, "/html/$1$2/");
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const target = searchParams.get("url");
  if (!target) {
    return new NextResponse("Missing url", { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(sanitizeArxivImageUrl(target));
  } catch {
    return new NextResponse("Invalid url", { status: 400 });
  }

  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
    return new NextResponse("Host not allowed", { status: 403 });
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: { "User-Agent": "PaperCompass/0.1 (research-reader)" },
      cache: "no-store",
    });
    if (!res.ok) {
      return new NextResponse("Upstream image unavailable", {
        status: res.status,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const contentType = res.headers.get("content-type") || "image/png";
    if (!contentType.startsWith("image/")) {
      return new NextResponse("Not an image", {
        status: 415,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const buf = await res.arrayBuffer();
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch {
    return new NextResponse("Failed to fetch image", {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
