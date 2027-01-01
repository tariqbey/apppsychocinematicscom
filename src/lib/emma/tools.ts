/**
 * Runs Emma's tool calls in the browser, under the user's own session (RLS).
 * The list the model sees lives in supabase/functions/_shared/emma-tools-schema.ts;
 * keep the two in sync.
 */
import { runCoachTool } from "@/lib/coachTools";
import { MEMORY_TOOL_NAMES, runMemoryTool } from "@/lib/ava/memoryTools";
import { runAvaUiTool, type AvaUiActions } from "@/lib/ava/uiTools";
import { offerCoachAimDraft, type CoachAimDraft } from "@/lib/chiefAim";

type Json = Record<string, unknown>;

const UI_TOOL_NAMES = new Set(["navigate_to", "show_visual"]);

const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : undefined);

export async function runEmmaTool(userId: string, name: string, args: Json, ui: AvaUiActions): Promise<Json> {
  try {
    if (name === "draft_chief_aim") {
      const draft: CoachAimDraft = {
        what: str(args.what, 600),
        quantity: str(args.quantity, 200),
        byWhen: str(args.by_when, 80),
        why: str(args.why, 1000),
        exchange: str(args.exchange, 600),
        plan: str(args.plan, 2000),
        alliance: str(args.alliance, 400),
      };
      if (!Object.values(draft).some(Boolean)) return { error: { message: "No answers were sent to draft." } };
      if (ui.currentPath().split("?")[0] !== "/") ui.navigate("/");
      offerCoachAimDraft(draft);
      return {
        success: true,
        note: "The builder is open with the draft. Nothing is saved until the user reads it and signs on the last step.",
      };
    }
    if (UI_TOOL_NAMES.has(name)) {
      return runAvaUiTool(name, args, ui) ?? { error: { message: `Can't run ${name}` } };
    }
    const result = MEMORY_TOOL_NAMES.has(name) ? await runMemoryTool(userId, name, args) : await runCoachTool(userId, name, args);
    if (MEMORY_TOOL_NAMES.has(name)) window.dispatchEvent(new CustomEvent("ava:memory-changed"));
    // The shared runners answer "nothing there yet" as { error: "..." }. To Nuance an error means
    // the call failed and may be retried, so pass those on as a plain answer instead.
    if (typeof result.error === "string") return { result: result.error };
    return result;
  } catch (e) {
    return { error: { message: e instanceof Error ? e.message : `${name} failed` } };
  }
}
