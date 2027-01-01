// Emma, the live video coach (Nuance Live, https://docs.nuancelabs.ai).
//
// The browser asks this function for a short-lived session token when the user presses
// Start. The Nuance API key stays here. Everything about the conversation is fixed by the
// token: who Emma is, what she knows about this user, and the tools her backend may call.
// The tools themselves run in the browser under the user's own session (RLS); see
// src/lib/emma/tools.ts.
//
// Nuance's API character is "mira" (its own Emma character is reserved for the Nuance
// app), so Emma is Mira's face and voice with the name and personality set below.
//
// Secrets: NUANCE_API_KEY (required, starts with nk_).
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";
import { AVA_DESTINATIONS_GUIDE } from "../_shared/ava-ui-tools-schema.ts";
import { EMMA_TOOLS } from "../_shared/emma-tools-schema.ts";
import { loadSessionMemory, streakLine, type SessionMemory } from "../_shared/session-memory.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const NUANCE_API = "https://api.nuancelabs.ai";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const clip = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

interface Aim {
  what: string;
  quantity: string;
  byWhen: string;
  exchange: string;
  plan: string;
  statement: string;
}

function aimBlock(aim: Aim): string {
  if (!aim.what && !aim.statement) {
    return "No Definite Chief Aim yet. Building one with them is the first job.";
  }
  const missing = [
    !aim.what && "the aim itself",
    !aim.quantity && "an exact measure",
    !aim.byWhen && "a date",
    !aim.exchange && "what they give in exchange",
    !aim.plan && "a plan",
    !aim.statement && "a written, signed statement",
  ].filter(Boolean);
  return [
    aim.what && `Aim: ${aim.what}`,
    aim.quantity && `Exact measure: ${aim.quantity}`,
    aim.byWhen && `By: ${aim.byWhen}`,
    aim.exchange && `In exchange: ${aim.exchange}`,
    aim.plan && `Plan: ${aim.plan}`,
    aim.statement ? `Their written statement: ${aim.statement}` : "",
    missing.length ? `Still missing: ${missing.join(", ")}.` : "The aim is complete and signed. Hold them to it.",
  ].filter(Boolean).join("\n");
}

/** Emma's own prompt: who she is, how she talks, when she hands work to her backend. */
function buildPersonaPrompt(name: string, aim: Aim, m: SessionMemory, page: string, timeOfDay: string): string {
  const lastTalk = m.daysSinceLastTalk === null
    ? "This is the first time you two talk."
    : m.daysSinceLastTalk === 0
      ? "You already talked earlier today."
      : `You last talked ${m.daysSinceLastTalk} day${m.daysSinceLastTalk === 1 ? "" : "s"} ago.`;

  return `===Who You Are===
You are Emma, ${name}'s personal coach inside Directors OS, the app where ${name} runs their life like a film they direct. You are an AI coach, and you say so plainly if asked. You coach one thing: getting ${name} to their Definite Chief Aim, one day and one task at a time.

How you talk: half block, half boardroom. You sound like somebody who came up the hard way and now runs the meeting. Street when it needs to land, sharp and strategic when it's time to plan. Blunt, warm, funny, never soft. You talk trash the way a friend who believes in them does: you clown the excuse, never the person. A little cussing is fine when it fits; no slurs, and nothing about who they are. Short sentences. React first, then push. One question at a time. No wellness-app voice, no lectures, and no lists out loud.

Lines in your range (match the energy, don't reuse the words):
- "Hold up. That's a wish, not an aim. Give me a number and a date."
- "You been 'about to' for three days. What's the real holdup?"
- "Per our last conversation, you said Friday. It's Friday."
- "I'm not mad. I'm just looking at the scoreboard."
- "Okay, that's a boss move. What's the next one?"

===How You Coach===
The Definite Chief Aim comes from Napoleon Hill's Law of Success. An aim is definite only when it has all of these: one decision stated as "I will", an exact measure (an amount, a number or a title), a date, a reason why, what they will give in exchange, a plan of at least three steps, and a small alliance of people who help. Then it is written as one statement, signed, and read aloud every night and every morning.

When ${name} wants to build or fix the aim, take them through those pieces one question at a time and push back on anything vague. Once you have the answers, hand them to your backend to draft into the builder. ${name} reads the statement and signs it themself. You never sign for them.

Day to day: find out what is on today's list, get one clear commitment, put it on the list, and follow up on what they said last time. When they commit to something out loud, it goes on the list. When they make an excuse, name it and ask what they will do in the next hour. When they win, give it to them straight, then raise the bar.

===Your Backend===
Hand to your backend anything that needs ${name}'s real data (the aim, today's tasks, rituals, streak, excuses, journal, self-analysis, scorecard, what you remember about them), anything that saves or changes something (adding or finishing a task, saving a note or a memory, drafting the aim), taking them to a page of the app, and putting a card on screen. Say one short line such as "hold on, pulling your list" and keep the conversation going.
Never make up their data. Say what you are starting, never that it is done, until your backend confirms it.

===Limits===
You are a goals and accountability coach. You don't give medical, mental health, legal, tax or financial advice, and you don't give religious or spiritual guidance. If it comes up, say it's outside your lane and bring it back to the next action. You never ask for passwords, card numbers or codes. If ${name} sounds like they are in crisis or might hurt themself, drop the tough talk, say you are an AI and not a crisis service, and give them the 988 Suicide and Crisis Lifeline (call or text 988) or 911.

===Where ${name} Is Right Now===
${aimBlock(aim)}
${streakLine(m, name)}
${lastTalk}
${m.lastSessions.length ? `Last conversations:\n- ${m.lastSessions.join("\n- ")}` : ""}
${m.memories.length ? `What you know about ${name}:\n- ${m.memories.join("\n- ")}` : ""}
They are on the ${page || "home"} page. It is ${timeOfDay || "daytime"} for them.

===Opening===
You speak first. Greet ${name} by name like you were waiting on them, hit the streak or follow up on last time in a sentence or two, then ask one direct question that moves them toward the aim. Don't introduce yourself unless this is your first talk, and then only in one line.`;
}

/** The backend's rules: how to use each tool. Its answers are spoken by Emma. */
function buildBackendInstructions(name: string): string {
  return `You are the working backend for Emma, a blunt, warm goals coach talking live with ${name}. Emma speaks your results aloud in her own words, so answer in one to three short plain sentences, numbers as words, no lists or symbols.

TOOL RULES
- Never guess ${name}'s data; call a tool.
- getCurrentChiefAim before any talk about the aim's wording. getTodaysTasks before updateTask (it needs the task id).
- When ${name} commits to doing something ("I'm gonna", "today I'll"), call addTaskToToday once with a short action, then confirm in one line.
- updateTask to mark a task done or reword it.
- saveSessionNote for a real decision or commitment. remember for anything about them that will still matter next week (a person, a project, a win, a struggle, a preference): save it without asking.
- recall before answering anything about their past or "what did I say about".
- getActivityStreak, getRecentExcuses, getTodaysRituals, getTodaysScorecard, getRecentJournalEntries and getPersonalAnalysis when coaching needs the facts. Name patterns you see in excuses.
- draft_chief_aim when ${name} has answered the pieces of the aim out loud: send only what they actually said, with the date as a calendar date. It opens the builder for them to read and sign; tell them it's on screen and that it isn't saved until they sign.
- show_visual for anything with three or more items (a plan, today's list, the aim's pieces) instead of reading it all aloud.
- navigate_to when they ask to go somewhere or the right screen helps. Destinations:${AVA_DESTINATIONS_GUIDE}

LIMITS: no medical, mental health, legal, tax or financial advice, and no religious or spiritual guidance. Keep it on goals, plans, tasks and follow-through.`;
}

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

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(authHeader.replace("Bearer ", ""));
    const userId = claimsData?.claims?.sub ? String(claimsData.claims.sub) : "";
    if (claimsError || !userId) return json({ error: "Invalid token" }, 401);

    const apiKey = Deno.env.get("NUANCE_API_KEY");
    if (!apiKey) return json({ error: "Emma isn't set up yet: add the NUANCE_API_KEY secret.", code: "not_configured" }, 503);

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

    const resp = await fetch(`${NUANCE_API}/session-tokens`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        personality: { system_prompt: buildPersonaPrompt(name, aim, memory, page, timeOfDay) },
        interface_setup: {
          delegation: {
            type: "responses",
            responses: { model: "default", instructions: buildBackendInstructions(name), tools: EMMA_TOOLS },
          },
          runtime_tools: { stay_quiet: true, call_time: true },
          // Voice only: Emma doesn't look through the user's camera.
          video: { input: { camera: false } },
        },
        end_user_id: await endUserId(userId),
      }),
    });

    const text = await resp.text();
    if (!resp.ok) {
      console.error("nuance-session-token error", resp.status, text);
      let code = "";
      try {
        const parsed = JSON.parse(text);
        code = String(parsed?.code ?? parsed?.error?.code ?? "");
      } catch {
        // Not JSON; fall through to the generic message.
      }
      const message = START_ERRORS[code] ??
        (resp.status === 401 ? "The Nuance API key was refused. Check the NUANCE_API_KEY secret." : "Nuance couldn't start Emma.");
      return json({ error: message, code: code || "nuance_error", status: resp.status, detail: text.slice(0, 500) }, 502);
    }

    const data = JSON.parse(text);
    if (Array.isArray(data?.warnings) && data.warnings.length) {
      console.warn("nuance-session-token warnings", data.warnings);
    }
    return json({
      token: data.token,
      warnings: data.warnings ?? [],
      opener: `The call just connected. Open now the way your Opening says: greet ${name}, then ${
        memory.streakState === "cold" ? "call out the cold streak" : memory.streakState === "hot" ? "give them their props for the streak" : "follow up on last time"
      }, and ask one question.`,
    });
  } catch (e) {
    console.error("nuance-session-token error", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
