// Client-side helper to rasterize any PNG/JPG/SVG figure or dataURL snapshot
// to a compact max-1024px PNG base64 payload for Gemini Vision (works cleanly for SVGs too!).

export async function prepareImageForGemini(
  imageUrl?: string
): Promise<{ mimeType: string; data: string } | null> {
  if (!imageUrl || typeof window === "undefined") return null;

  const src = imageUrl.startsWith("data:")
    ? imageUrl
    : `/api/image?url=${encodeURIComponent(imageUrl)}`;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = src;
    });

    const natW = img.naturalWidth || img.width || 800;
    const natH = img.naturalHeight || img.height || 600;
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Warm paper backdrop so transparent SVGs have clean contrast for vision models
    ctx.fillStyle = "#faf8f4";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const dataUrl = canvas.toDataURL("image/png");
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) return null;
    return {
      mimeType: "image/png",
      data: dataUrl.slice(commaIdx + 1),
    };
  } catch {
    return null;
  }
}
