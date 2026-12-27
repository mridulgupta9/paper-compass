"use client";

import { AlertTriangle, CheckCircle2, CornerDownRight } from "lucide-react";
import type { VerificationStatus } from "@/lib/types";

interface ProofBadgeProps {
  verified?: VerificationStatus;
  sectionLabel?: string;
  sectionId?: string;
  paragraphId?: string;
  quote?: string;
  onJump?: (sectionId?: string, paragraphId?: string) => void;
}

export function ProofBadge({
  verified,
  sectionLabel,
  sectionId,
  paragraphId,
  quote,
  onJump,
}: ProofBadgeProps) {
  if (!verified && !quote) return null;

  const canJump = Boolean(onJump && (paragraphId || sectionId));

  if (verified === "exact" || verified === "fuzzy") {
    return (
      <button
        type="button"
        onClick={() => canJump && onJump?.(sectionId, paragraphId)}
        title={quote ? `Verbatim quote in paper: "${quote}"` : "Jump to source paragraph"}
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 cursor-pointer"
        style={{
          backgroundColor: "var(--accent-soft)",
          color: "var(--accent-ink)",
        }}
      >
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        <span>
          {verified === "exact" ? "Proof" : "Near-match"}
          {sectionLabel ? ` · ${sectionLabel.split(" ")[0]}` : ""}
        </span>
        {canJump && <CornerDownRight className="h-2.5 w-2.5 opacity-75" />}
      </button>
    );
  }

  return (
    <span
      title={
        quote
          ? `AI quoted: "${quote}" — could not verify verbatim in parsed text; please check full paper.`
          : "No verbatim quote matched; verify in full paper."
      }
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{
        backgroundColor: "var(--warn-soft)",
        color: "var(--warn)",
      }}
    >
      <AlertTriangle className="h-3 w-3 shrink-0" />
      <span>Paraphrase — Verify</span>
    </span>
  );
}
