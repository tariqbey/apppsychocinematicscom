// Credit prices and the server-side payment check for paid generation.
//
// The app charges by calling `deduct-credits` and then calling the generation
// function. Nothing used to tie the two together, so the generation functions
// could be called without paying. `consumePaidGeneration` closes that: a paid
// generation function only runs when the caller has a recent, unused charge of
// the right size, and each charge can be used once.
import type { Caller } from "./auth.ts";

// Provider costs in dollars.
export const API_COSTS: Record<string, Record<string, number>> = {
  video: {
    "wan-ai/wan2.1-t2v-480p": 0.02,
    "wan-ai/wan2.1-i2v-480p": 0.02,
    "kling-ai/v1.0/text-to-video": 0.03,
    "kling-ai/v1.0/image-to-video": 0.03,
    "kling-ai/v1.0/video-to-video": 0.04,
    "google/veo3-fast": 0.05,
    "google/veo3-fast/image-to-video": 0.05,
    "google/veo3": 0.10,
    "kie-sora-2": 0.015,
    default: 0.02,
  },
  image: { "2k": 0.03, "4k": 0.05, default: 0.03 },
  music: { default: 0.12 },
  tts: { default: 0.02 },
  voiceChange: { default: 0.05 },
  ai: { default: 0.01 },
};

export const MARKUP_DOLLARS = 0.10;
export const dollarsToCredits = (dollars: number): number => Math.round(dollars * 100);

export interface CostInput {
  mediaType: string;
  duration?: number;
  resolution?: string;
  model?: string;
}

/** Provider cost in dollars, from the price table only. */
export function baseCostDollars({ mediaType, duration, resolution, model }: CostInput): number {
  if (mediaType === "video") {
    const seconds = Number(duration) > 0 ? Number(duration) : 10;
    const perSecond = model && API_COSTS.video[model] ? API_COSTS.video[model] : API_COSTS.video.default;
    return seconds * perSecond;
  }
  if (mediaType === "image") {
    return (resolution ?? "2k").toLowerCase().includes("4k") ? API_COSTS.image["4k"] : API_COSTS.image["2k"];
  }
  return API_COSTS[mediaType]?.default ?? 0;
}

export function creditsFor(input: CostInput): number {
  return dollarsToCredits(baseCostDollars(input) + MARKUP_DOLLARS);
}

const RECEIPT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Marks one recent unused charge of at least `minCredits` as spent on this
 * generation. Admins pass without a charge, as they do in `deduct-credits`.
 * Returns the charge id so a failed generation can hand it back.
 */
export async function consumePaidGeneration(
  caller: Caller,
  mediaType: string,
  minCredits: number,
): Promise<{ ok: true; receiptId: string | null } | { ok: false }> {
  if (await caller.isAdmin()) return { ok: true, receiptId: null };

  const since = new Date(Date.now() - RECEIPT_WINDOW_MS).toISOString();
  const { data: receipts } = await caller.admin
    .from("credit_transactions")
    .select("id, amount")
    .eq("user_id", caller.userId)
    .eq("transaction_type", "generation")
    .eq("media_type", mediaType)
    .is("generation_id", null)
    .lte("amount", -minCredits)
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(5);

  for (const receipt of receipts ?? []) {
    // The `is null` filter makes this a claim: two requests racing for the same
    // charge cannot both win it.
    const { data: claimed } = await caller.admin
      .from("credit_transactions")
      .update({ generation_id: `used:${crypto.randomUUID()}` })
      .eq("id", receipt.id)
      .is("generation_id", null)
      .select("id");
    if (claimed && claimed.length > 0) return { ok: true, receiptId: receipt.id };
  }
  return { ok: false };
}

/** Hands a charge back when the generation never started, so a retry can use it. */
export async function releasePaidGeneration(caller: Caller, receiptId: string | null) {
  if (!receiptId) return;
  await caller.admin.from("credit_transactions").update({ generation_id: null }).eq("id", receiptId);
}

export function paymentRequired(cors: Record<string, string>) {
  return new Response(
    JSON.stringify({ success: false, error: "Insufficient credits", code: "E1009" }),
    { status: 402, headers: { ...cors, "Content-Type": "application/json" } },
  );
}
