// Emma, the live video coach (Nuance Live, https://docs.nuancelabs.ai).
//
// The page asks this function for a short-lived session token when the user presses
// Call Emma. The Nuance API key stays here, in Vercel's environment. Everything about
// the conversation is fixed by the token: who Emma is, what she knows about this user,
// and the tools her backend may call. The tools themselves run in the browser under the
// user's own session (RLS); see src/lib/emma/tools.ts.
//
// Nuance's API character is "mira" (its own Emma character is reserved for the Nuance
// app), so Emma is Mira's face and voice with the name and personality in _emma/prompt.ts.
//
// Environment: NUANCE_API_KEY (secret, starts with nk_), SUPABASE_URL, SUPABASE_ANON_KEY.
import { createClient } from "@supabase/supabase-js";
import { buildBackendInstructions, buildPersonaPrompt, type Aim } from "./_emma/prompt.js";
import { EMMA_TOOLS } from "./_emma/tools-schema.js";
import { loadSessionMemory } from "../supabase/functions/_shared/session-memory.js";

export const config = { runtime: "edge" };

const NUANCE_API = "https://api.nuancelabs.ai";

// The app is served from more than one address, so the page may call this cross-origin.
// The caller is identified by their login token, never by cookies, so any origin may ask.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS },
  });
}

const clip = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

async function endUserId(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId));
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `u_${hex.slice(0, 40)}`;
}

const START_ERRORS: Record<string, string> = {
  credits_spent: "Emma is out of talk time. Add credits on the Nuance platform's Billing page.",
  start_limit: "Emma has started too many conversations this hour. Try again in a bit.",
  app_review_held: "Nuance is still reviewing Emma's setup. Try again later today.",
  organization_paused: "Emma is paused on the Nuance account. Check the Nuance platform.",
  policy_curfew: "Emma is paused for this account for now. Try again later.",
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in to talk to Emma." }, 401);

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseKey) return json({ error: "Emma isn't set up yet: the backend address is missing.", code: "not_configured" }, 503);

    // Everything below runs as the signed-in user, so row-level security applies.
    const userClient = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(authHeader.slice("Bearer ".length));
    const userId = userData?.user?.id;
    if (userError || !userId) return json({ error: "Sign in again to talk to Emma." }, 401);

    const apiKey = process.env.NUANCE_API_KEY;
    if (!apiKey) return json({ error: "Emma isn't set up yet: the Nuance key hasn't been added.", code: "not_configured" }, 503);

    const body = await req.json().catch(() => ({}));
    const page = clip(body?.currentPage, 120);
    const timeOfDay = clip(body?.timeOfDay, 20);

    const [{ data: profile }, memory] = await Promise.all([
      userClient
        .from("user_profiles")
        .select(
          "display_name, director_character_name, chief_aim_what, chief_aim_by_when, chief_aim_exchange, chief_aim_plan, chief_aim_definite_quantity, chief_aim_written_statement",
        )
        .eq("user_id", userId)
        .maybeSingle(),
      loadSessionMemory(userClient, userId),
    ]);

    const name = clip(profile?.display_name || profile?.director_character_name, 80) || "Director";
    const aim: Aim = {
      what: clip(profile?.chief_aim_what, 600),
      quantity: clip(profile?.chief_aim_definite_quantity, 200),
      byWhen: clip(profile?.chief_aim_by_when, 80),
      exchange: clip(profile?.chief_aim_exchange, 600),
      plan: clip(profile?.chief_aim_plan, 1200),
      statement: clip(profile?.chief_aim_written_statement, 2500),
    };
    // Keep the prompt well under Nuance's 20,000-character limit.
    memory.memories = memory.memories.slice(0, 30).map((line) => clip(line, 240));
    memory.lastSessions = memory.lastSessions.slice(0, 3).map((line) => clip(line, 500));

    const systemPrompt = buildPersonaPrompt(name, aim, memory, page, timeOfDay);
    const interfaceSetup = {
      delegation: {
        type: "responses",
        responses: { model: "default", instructions: buildBackendInstructions(name), tools: EMMA_TOOLS },
      },
      runtime_tools: { stay_quiet: true, call_time: true },
      // Voice only: Emma doesn't look through the user's camera.
      video: { input: { camera: false } },
    };
    const endUser = await endUserId(userId);
    const mint = (personaId?: string) =>
      fetch(`${NUANCE_API}/session-tokens`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          personality: { system_prompt: systemPrompt, ...(personaId ? { persona_id: personaId } : {}) },
          interface_setup: interfaceSetup,
          end_user_id: endUser,
        }),
      });

    // Ask for the face set in EMMA_PERSONA_ID (Nuance's own "emma" unless changed). Nuance
    // keeps some characters for its own app; when it refuses the face, fall back to the
    // default one so the call still starts, and log which faces it says are allowed.
    const wanted = (process.env.EMMA_PERSONA_ID ?? "emma").trim();
    let persona = wanted || "default";
    let resp = await mint(wanted || undefined);
    if (!resp.ok && wanted) {
      const refusal = await resp.clone().text();
      if (/unknown_persona|reserved_persona|persona_unavailable/.test(refusal)) {
        console.warn("nuance-token persona refused", wanted, refusal.slice(0, 600));
        persona = "default";
        resp = await mint();
      }
    }
    console.log("nuance-token persona used", persona);

    const text = await resp.text();
    if (!resp.ok) {
      console.error("nuance-token error", resp.status, text);
      let code = "";
      try {
        const parsed = JSON.parse(text);
        code = String(parsed?.code ?? parsed?.error?.code ?? "");
      } catch {
        // Not JSON; fall through to the generic message.
      }
      const message = START_ERRORS[code] ??
        (resp.status === 401 ? "The Nuance key was refused. Check the NUANCE_API_KEY value." : "Nuance couldn't start Emma.");
      return json({ error: message, code: code || "nuance_error", status: resp.status, detail: text.slice(0, 500) }, 502);
    }

    const data = JSON.parse(text);
    if (Array.isArray(data?.warnings) && data.warnings.length) console.warn("nuance-token warnings", data.warnings);
    return json({
      token: data.token,
      persona,
      warnings: data.warnings ?? [],
      opener: `The call just connected. Open now the way your Opening says: greet ${name}, then ${
        memory.streakState === "cold" ? "call out the cold streak" : memory.streakState === "hot" ? "give them their props for the streak" : "follow up on last time"
      }, and ask one question.`,
    });
  } catch (e) {
    console.error("nuance-token error", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
}
