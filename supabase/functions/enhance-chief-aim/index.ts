import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ENHANCE_PROMPTS: Record<string, string> = {
  what: `You are an expert at crafting powerful Definite Chief Aim statements based on Napoleon Hill's principles.

The user has written their initial answer for "What they truly want". Your job is to enhance it into a powerful, emotionally-charged, specific vision statement.

Rules:
- Keep the core intention but make it vivid, specific, and measurable
- Write in first person present tense ("I am..." or "I have...")
- Make it emotionally compelling - it should stir the soul when read aloud
- Include sensory details when possible
- Keep it concise (2-4 sentences max)
- Do NOT add deadlines or plans - just focus on the WHAT

Return ONLY the enhanced statement, no explanations.`,

  byWhen: `You are an expert at crafting powerful Definite Chief Aim deadlines.

The user has written their initial deadline. Your job is to enhance it into a powerful, specific commitment.

Rules:
- Convert vague timeframes into specific dates when possible
- Add conviction language ("By [date], I will have...")
- If they gave a specific date, keep it but add emotional weight
- Keep it to 1-2 sentences max

Return ONLY the enhanced deadline statement, no explanations.`,

  exchange: `You are an expert at crafting powerful "Exchange" statements for Definite Chief Aims.

The user has written what they're willing to give in exchange for their goal. Your job is to enhance it into a powerful commitment statement.

Rules:
- Make the commitment specific and actionable
- Frame it as a willing sacrifice, not a burden
- Include both what they'll give up AND what habits they'll develop
- Write with conviction and ownership
- Keep it to 2-4 sentences max

Return ONLY the enhanced exchange statement, no explanations.`,

  plan: `You are an expert strategist and action planner based on Napoleon Hill's Laws of Success.

The user has written their overall plan or strategy for achieving their Definite Chief Aim. Your job is to enhance it into a powerful, actionable master plan.

CRITICAL: You will receive context about their goal (what they want). Use this to suggest SPECIFIC strategies and actions tailored to their objective.

Rules:
- Take their initial idea and expand it into a comprehensive yet concise plan
- Include 3-5 specific, actionable strategies
- Suggest concrete steps they may not have thought of (resources, skills to develop, people to connect with, tools to use)
- Make each action measurable with clear milestones
- Start each item with power verbs (Build, Create, Launch, Connect, Master, etc.)
- Include both immediate actions (this week) and longer-term phases
- If their goal involves business, suggest marketing, systems, or revenue strategies
- If their goal involves health, suggest specific habits, accountability measures
- If their goal involves skills, suggest learning resources, practice schedules
- Format clearly with line breaks between major action items
- Write with conviction and ownership (I will, I am, etc.)

Return ONLY the enhanced plan statement, no explanations.`,

  why: `You are an expert at crafting Definite Chief Aim statements based on Napoleon Hill's "what, when, why and how" formula.

The user has written WHY they want their aim. Sharpen it.

Rules:
- Keep their real reason. Do not invent family members, hardships or facts they did not state
- Make it concrete and personal: who it is for and what changes for them
- First person, plain words, no slogans
- 1-3 sentences
- It will follow the words "I want this because", so do not begin with "Because" or "I want"

Return ONLY the sharpened reason, no explanations.`,

  statement: `You are an expert editor of written Definite Chief Aim statements in the manner Napoleon Hill teaches in The Law of Success: a clear, concise written statement of the aim and of the plan, which the person signs and reads aloud every night and every morning.

The user will give you their full statement. Tighten it so it reads well aloud.

Rules:
- Keep every fact exactly: the aim, the measure, the date, the reason, what they give, each plan step, every name
- Do not add new promises, numbers, dates, people or steps
- First person. Say it as decided ("I will", "I am"), never as a wish
- Plain, strong words that can be spoken in one breath per sentence. No headings, no markdown, no bullet symbols; numbered plan steps may stay numbered
- Keep the closing commitment to read it aloud night and morning
- Do not add a signature line
- Keep it about the same length or shorter

Return ONLY the statement, no explanations.`,
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Authenticate user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } }
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims?.sub) {
      return new Response(
        JSON.stringify({ error: "Invalid token" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { field, userInput, fullAim } = await req.json();

    if (!field || typeof userInput !== "string" || !userInput.trim() || userInput.length > 6000) {
      return new Response(
        JSON.stringify({ error: "Missing field or userInput" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const systemPrompt = ENHANCE_PROMPTS[field];
    if (!systemPrompt) {
      return new Response(
        JSON.stringify({ error: "Invalid field" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) {
      throw new Error("LOVABLE_API_KEY is not configured");
    }

    // Build context from other fields if available
    let contextNote = "";
    if (fullAim) {
      const parts = [];
      // For the plan field, always prioritize showing the goal
      if (field === "plan" && fullAim.what) {
        parts.push(`THEIR GOAL/OBJECTIVE: ${fullAim.what}`);
        if (fullAim.byWhen) parts.push(`Their deadline: ${fullAim.byWhen}`);
        if (fullAim.exchange) parts.push(`What they're willing to give: ${fullAim.exchange}`);
      } else {
        if (fullAim.what && field !== "what") parts.push(`Their goal: ${fullAim.what}`);
        if (fullAim.byWhen && field !== "byWhen") parts.push(`Their deadline: ${fullAim.byWhen}`);
        if (fullAim.exchange && field !== "exchange") parts.push(`Their exchange: ${fullAim.exchange}`);
        if (fullAim.plan && field !== "plan") parts.push(`Their plan: ${fullAim.plan}`);
      }
      if (fullAim.quantity) parts.push(`The exact measure of their aim: ${fullAim.quantity}`);
      if (fullAim.why && field !== "why") parts.push(`Why they want it: ${fullAim.why}`);
      if (parts.length > 0) {
        contextNote = `\n\nContext from their Chief Aim:\n${parts.join("\n")}`;
      }
    }

    console.log(`Enhancing Chief Aim field: ${field}`);

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: systemPrompt + contextNote },
          { role: "user", content: userInput },
        ],
        max_tokens: field === "statement" ? 1200 : 500,
      }),
    });

    if (!response.ok) {
      if (response.status === 429) {
        return new Response(
          JSON.stringify({ error: "Rate limit exceeded. Please try again later." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (response.status === 402) {
        return new Response(
          JSON.stringify({ error: "Credits exhausted. Please add more credits." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const errorText = await response.text();
      console.error("AI gateway error:", response.status, errorText);
      throw new Error("AI enhancement failed");
    }

    const data = await response.json();
    const enhanced = data.choices?.[0]?.message?.content?.trim();

    if (!enhanced) {
      throw new Error("No response from AI");
    }

    return new Response(
      JSON.stringify({ enhanced }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Enhance Chief Aim error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
