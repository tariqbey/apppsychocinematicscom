// Emma's tools for Nuance Live (Responses delegation). Nuance runs at most 16 tools per
// conversation, so this is a chosen set, not everything Ava has.
// Keep in sync with src/lib/emma/tools.ts, which runs them in the browser.
import { COACH_FUNCTION_TOOLS } from "../../supabase/functions/_shared/coach-tools-schema.js";
import { MEMORY_FUNCTION_TOOLS } from "../../supabase/functions/_shared/memory-tools-schema.js";
import { AVA_UI_TOOLS } from "../../supabase/functions/_shared/ava-ui-tools-schema.js";

type Tool = {
  type: string;
  name: string;
  description: string;
  parameters: unknown;
  annotations?: { readOnlyHint?: boolean; idempotentHint?: boolean };
};

const ALL: Tool[] = [...COACH_FUNCTION_TOOLS, ...MEMORY_FUNCTION_TOOLS, ...AVA_UI_TOOLS] as unknown as Tool[];

const READ_ONLY = { readOnlyHint: true };
const REPEATABLE = { readOnlyHint: false, idempotentHint: true };
/** Never run twice for one request: it would add a second task, note or memory. */
const ONCE = { readOnlyHint: false, idempotentHint: false };

/** name -> [annotations, description override] */
const CHOSEN: Record<string, [Tool["annotations"], string?]> = {
  getCurrentChiefAim: [
    READ_ONLY,
    "The user's Definite Chief Aim: what, exact measure, by when, exchange, plan, and the written statement with its signature if they signed one.",
  ],
  getTodaysTasks: [READ_ONLY],
  getTodaysRituals: [READ_ONLY],
  getActivityStreak: [READ_ONLY],
  getRecentExcuses: [READ_ONLY],
  getRecentJournalEntries: [READ_ONLY],
  getPersonalAnalysis: [READ_ONLY],
  getTodaysScorecard: [READ_ONLY],
  addTaskToToday: [ONCE],
  updateTask: [REPEATABLE],
  saveSessionNote: [ONCE],
  remember: [ONCE],
  recall: [READ_ONLY],
  navigate_to: [REPEATABLE, "Take the user to a page in the app. Use when they ask to go somewhere or when the right screen helps."],
  show_visual: [
    REPEATABLE,
    "Put a card on screen under Emma: a title plus short text (paragraphs or '- ' bullets). Use for plans, lists, numbers and steps that are easier to see than hear.",
  ],
};

const DRAFT_CHIEF_AIM: Tool = {
  type: "function",
  name: "draft_chief_aim",
  description:
    "Open the Definite Chief Aim builder filled in with the answers the user just gave out loud, so they can read the statement and sign it themselves. Nothing is saved until they sign. Send only the parts they actually answered.",
  parameters: {
    type: "object",
    properties: {
      what: { type: "string", description: "The aim as one decision, starting with 'I will'." },
      quantity: { type: "string", description: "The exact measure: an amount, a number or a title." },
      by_when: { type: "string", description: "The deadline as a calendar date, e.g. 'December 31, 2027'." },
      why: { type: "string", description: "Why it matters to them." },
      exchange: { type: "string", description: "What they will give in return." },
      plan: { type: "string", description: "The plan, one step per line." },
      alliance: { type: "string", description: "Names of the people in their alliance, separated by commas." },
    },
    additionalProperties: false,
  },
  annotations: REPEATABLE,
};

export const EMMA_TOOLS: Tool[] = [
  ...Object.entries(CHOSEN).flatMap(([name, [annotations, description]]) => {
    const tool = ALL.find((t) => t.name === name);
    return tool ? [{ ...tool, description: description ?? tool.description, annotations }] : [];
  }),
  DRAFT_CHIEF_AIM,
];
