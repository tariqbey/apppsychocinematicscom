/**
 * Definite Chief Aim — shared logic for the builder and the places that show it.
 *
 * Follows Napoleon Hill's instructions in Lesson Two of The Law of Success:
 * decide the aim, know "what, when, why and how" (the WWWH formula), write a
 * clear, concise statement of it and of the plan, form a friendly alliance
 * (Master Mind), sign it, and read it aloud every night and morning.
 */
import { format, isValid, parse, parseISO, differenceInCalendarDays } from "date-fns";

/** The four legacy fields every other feature in the app already reads. */
export interface ChiefAimCore {
  what: string;
  byWhen: string;
  exchange: string;
  plan: string;
}

/** Everything the builder collects. */
export interface ChiefAimDraft extends ChiefAimCore {
  /** The exact measure of the aim: an amount, a title, a number. */
  quantity: string;
  /** ISO date (yyyy-MM-dd) behind the readable `byWhen`. */
  deadlineISO: string;
  why: string;
  /** Percent of earnings to save, as Hill asks the statement to provide for. */
  savingsPercent: string;
  /** Master Mind alliance: names, one per entry. */
  alliance: string;
  statement: string;
  signedName: string;
  /** ISO date the statement was signed. */
  signedOn: string;
  formulaSigned: boolean;
}

/** What gets written to the profile when the builder saves. */
export interface ChiefAimSavePayload extends ChiefAimCore {
  quantity?: string;
  statement?: string;
  selfConfidenceFormula?: string | null;
}

export const EMPTY_DRAFT: ChiefAimDraft = {
  what: "",
  byWhen: "",
  exchange: "",
  plan: "",
  quantity: "",
  deadlineISO: "",
  why: "",
  savingsPercent: "",
  alliance: "",
  statement: "",
  signedName: "",
  signedOn: "",
  formulaSigned: false,
};

/**
 * Hill's Self-Confidence Formula (Lesson Three), which he instructs the student
 * to copy, sign, commit to memory and repeat aloud once a day. Lightly condensed.
 */
export const SELF_CONFIDENCE_FORMULA: string[] = [
  "I know that I have the ability to achieve the object of my definite purpose, therefore I demand of myself persistent, aggressive and continuous action toward its attainment.",
  "I realize that the dominating thoughts of my mind eventually reproduce themselves in outward, bodily action, and gradually transform themselves into physical reality, therefore I will concentrate my mind for thirty minutes daily upon the task of thinking of the person I intend to be, by creating a mental picture of this person and then transforming that picture into reality through practical service.",
  "I know that through the principle of Auto-suggestion, any desire that I persistently hold in my mind will eventually seek expression through some practical means of realizing it, therefore I shall devote ten minutes daily to demanding of myself the development of the factors named in the lessons of the Law of Success.",
  "I have clearly mapped out and written down a description of my definite purpose in life. I have set a price on my services; a price that I intend to earn and receive, through strict application of the principle of efficient, satisfactory service which I will render in advance.",
  "I fully realize that no wealth or position can long endure unless built upon truth and justice, therefore I will engage in no transaction which does not benefit all whom it affects. I will succeed by attracting to me the forces I wish to use, and the co-operation of other people. I will cause others to believe in me because I will believe in them and in myself.",
];

const DATE_FORMATS = [
  "MMMM d, yyyy",
  "MMMM do, yyyy",
  "MMM d, yyyy",
  "MMMM d yyyy",
  "MM/dd/yyyy",
  "M/d/yyyy",
  "yyyy-MM-dd",
  "MMMM yyyy",
];

/** Pull a date out of a free-text deadline such as "By December 31, 2027, I will…". */
export function parseDeadline(text: string): Date | null {
  const raw = (text || "").trim();
  if (!raw) return null;

  const candidates = [raw];
  const worded = raw.match(
    /(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}/i,
  );
  if (worded) candidates.push(worded[0].replace(/(\d)(st|nd|rd|th)/i, "$1").replace(".", ""));
  const numeric = raw.match(/\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/);
  if (numeric) candidates.push(numeric[0]);

  for (const candidate of candidates) {
    for (const fmt of DATE_FORMATS) {
      const parsed = parse(candidate, fmt, new Date());
      if (isValid(parsed) && parsed.getFullYear() > 1900) return parsed;
    }
  }
  return null;
}

/** "December 31, 2027" — the format the dashboard countdown reads. */
export function formatDeadline(iso: string): string {
  if (!iso) return "";
  const date = parseISO(iso);
  return isValid(date) ? format(date, "MMMM d, yyyy") : "";
}

export function toISODate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function daysUntil(iso: string): number | null {
  if (!iso) return null;
  const date = parseISO(iso);
  if (!isValid(date)) return null;
  return differenceInCalendarDays(date, new Date());
}

export function planSteps(plan: string): string[] {
  return (plan || "")
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

export function allianceNames(alliance: string): string[] {
  return (alliance || "")
    .split(/[\n,;]+/)
    .map((name) => name.trim())
    .filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Definiteness check                                                   */
/* ------------------------------------------------------------------ */

export interface DefinitenessCheck {
  id: string;
  label: string;
  passed: boolean;
  /** What to do about it when it fails. */
  fix: string;
  /** Builder step that fixes it. */
  step: ChiefAimStepId;
}

export type ChiefAimStepId = "what" | "byWhen" | "why" | "exchange" | "plan" | "statement";

const WISH_WORDS = /\b(i\s+(?:want|wish|hope|would like|'d like)|try(?:ing)?\s+to|someday|one day|maybe|hopefully)\b/i;
const VAGUE_WORDS = /\b(more money|a lot of|lots of|better life|be successful|be rich|be happy|financial freedom|be wealthy|do better|get ahead)\b/i;

const wordCount = (text: string) => (text || "").trim().split(/\s+/).filter(Boolean).length;

/**
 * Hill: "The key-note of this entire lesson may be found in the word definite."
 * These checks are instant and run on the device — no AI call.
 */
export function checkDefiniteness(draft: ChiefAimDraft): DefinitenessCheck[] {
  const aimText = `${draft.what} ${draft.quantity}`;
  const days = daysUntil(draft.deadlineISO);

  return [
    {
      id: "decided",
      label: "Stated as a decision, not a wish",
      passed: wordCount(draft.what) >= 4 && !WISH_WORDS.test(draft.what),
      fix: 'Replace "I want / I hope / try to" with "I will" or "I am".',
      step: "what",
    },
    {
      id: "measured",
      label: "Has an exact measure",
      passed: draft.quantity.trim().length > 0 && /\d/.test(aimText) && !VAGUE_WORDS.test(draft.what),
      fix: "Name the exact amount, number or title so you can tell the day it is done.",
      step: "what",
    },
    {
      id: "dated",
      label: "Has a definite date ahead of you",
      passed: days !== null && days > 0,
      fix: "Pick the exact day it will be done.",
      step: "byWhen",
    },
    {
      id: "why",
      label: "Says why you want it",
      passed: wordCount(draft.why) >= 6,
      fix: "Write the reason that will still move you on a bad day.",
      step: "why",
    },
    {
      id: "exchange",
      label: "Names the service you give in return",
      passed: wordCount(draft.exchange) >= 8,
      fix: "Say what you will give — the work, the service, the hours.",
      step: "exchange",
    },
    {
      id: "plan",
      label: "Plan has at least three steps",
      passed: planSteps(draft.plan).length >= 3,
      fix: "Put each step on its own line, starting with the first one you can do this week.",
      step: "plan",
    },
    {
      id: "alliance",
      label: "Names your alliance",
      passed: allianceNames(draft.alliance).length >= 1,
      fix: "Name at least one person who is for you and will back this aim.",
      step: "plan",
    },
  ];
}

/* ------------------------------------------------------------------ */
/* The written statement                                                */
/* ------------------------------------------------------------------ */

const sentence = (text: string) => {
  const trimmed = (text || "").trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

const lowerFirst = (text: string) => {
  const trimmed = (text || "").trim();
  // Keep "I", "I'm", "I will" and acronyms as written.
  if (!trimmed || /^I\b/.test(trimmed) || /^[A-Z]{2,}/.test(trimmed)) return trimmed;
  return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
};

const joinNames = (names: string[]) => {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

/**
 * Compose the written statement from the answers. Plain and first-person,
 * in the shape of the statements Hill has his students write and sign.
 */
export function composeStatement(draft: ChiefAimDraft): string {
  const paragraphs: string[] = [];
  // Older aims hold a sentence here ("By the end of next year…"); use the date in it when there is one.
  const parsedDeadline = parseDeadline(draft.byWhen);
  const deadline =
    formatDeadline(draft.deadlineISO) ||
    (parsedDeadline ? formatDeadline(toISODate(parsedDeadline)) : draft.byWhen.trim().replace(/^by\s+/i, "").replace(/[.,;]+$/, ""));
  const what = draft.what.trim();
  const quantity = draft.quantity.trim();

  if (what) {
    const opening = deadline ? `By ${deadline}, ${lowerFirst(what)}` : what;
    let first = sentence(opening);
    if (quantity && !what.toLowerCase().includes(quantity.toLowerCase())) {
      first += ` The exact measure of my aim is ${sentence(quantity)}`;
    }
    paragraphs.push(`My definite chief aim: ${first}`);
  }

  if (draft.why.trim()) {
    paragraphs.push(`I want this because ${sentence(lowerFirst(draft.why))}`);
  }

  if (draft.exchange.trim()) {
    let giving = `In return for it I will give ${sentence(lowerFirst(draft.exchange.replace(/^i\s+(?:will|am willing to)\s+(?:give|invest)\s+/i, "")))}`;
    const percent = draft.savingsPercent.trim().replace(/%/g, "");
    if (percent) giving += ` I will save ${percent}% of all that I earn.`;
    paragraphs.push(giving);
  }

  const steps = planSteps(draft.plan);
  if (steps.length === 1) {
    paragraphs.push(`My plan: ${sentence(steps[0])}`);
  } else if (steps.length > 1) {
    paragraphs.push(`My plan:\n${steps.map((step, index) => `${index + 1}. ${sentence(step)}`).join("\n")}`);
  }

  const names = allianceNames(draft.alliance);
  if (names.length) {
    paragraphs.push(
      `My alliance is ${joinNames(names)}. They know this aim, they are for me, and I will keep it from those who are not.`,
    );
  }

  if (paragraphs.length) {
    paragraphs.push(
      "I will read this statement aloud every night before I sleep and every morning when I rise, and as I read I will see myself already in possession of my aim. I will follow this plan, and change it when it needs changing, until my aim is reached.",
    );
  }

  return paragraphs.join("\n\n");
}

/** The signed formula as stored on the profile. */
export function composeSignedFormula(name: string, signedOn: string): string {
  const lines = SELF_CONFIDENCE_FORMULA.map((line, index) => `${["First", "Second", "Third", "Fourth", "Fifth"][index]}: ${line}`);
  const date = formatDeadline(signedOn);
  return `${lines.join("\n\n")}\n\nSigned: ${name.trim()}${date ? ` — ${date}` : ""}`;
}

/** The statement with its signature line, as it is read and stored. */
export function signStatement(statement: string, name: string, signedOn: string): string {
  const body = stripSignature(statement);
  if (!name.trim()) return body;
  const date = formatDeadline(signedOn);
  return `${body}\n\nSigned: ${name.trim()}${date ? ` — ${date}` : ""}`;
}

const SIGNATURE_LINE = /\n+Signed:\s*(.+?)(?:\s+—\s+(.+))?\s*$/;

export function stripSignature(statement: string): string {
  return (statement || "").replace(SIGNATURE_LINE, "").trim();
}

export function readSignature(statement: string): { name: string; date: string } | null {
  const match = (statement || "").match(SIGNATURE_LINE);
  return match ? { name: match[1].trim(), date: (match[2] || "").trim() } : null;
}

/* ------------------------------------------------------------------ */
/* Draft storage (answers that have no column of their own)             */
/* ------------------------------------------------------------------ */

type DraftExtras = Pick<ChiefAimDraft, "why" | "savingsPercent" | "alliance" | "deadlineISO" | "formulaSigned">;

const extrasKey = (userId?: string | null) => `chief-aim-extras:${userId || "anon"}`;

export function loadDraftExtras(userId?: string | null): Partial<DraftExtras> {
  try {
    const raw = localStorage.getItem(extrasKey(userId));
    return raw ? (JSON.parse(raw) as Partial<DraftExtras>) : {};
  } catch {
    return {};
  }
}

export function saveDraftExtras(userId: string | null | undefined, draft: ChiefAimDraft) {
  try {
    const extras: DraftExtras = {
      why: draft.why,
      savingsPercent: draft.savingsPercent,
      alliance: draft.alliance,
      deadlineISO: draft.deadlineISO,
      formulaSigned: draft.formulaSigned,
    };
    localStorage.setItem(extrasKey(userId), JSON.stringify(extras));
  } catch {
    // Storage can be unavailable (private mode); the statement still carries the answers.
  }
}

/** Build the working draft from what the profile holds plus this device's saved answers. */
export function buildDraft(
  saved: Partial<ChiefAimCore> & { quantity?: string | null; statement?: string | null; selfConfidenceFormula?: string | null },
  extras: Partial<DraftExtras> = {},
): ChiefAimDraft {
  const byWhen = saved.byWhen || "";
  const parsed = parseDeadline(byWhen);
  const signature = readSignature(saved.statement || "");
  const signedDate = signature?.date ? parseDeadline(signature.date) : null;

  return {
    ...EMPTY_DRAFT,
    what: saved.what || "",
    byWhen,
    exchange: saved.exchange || "",
    plan: saved.plan || "",
    quantity: saved.quantity || "",
    deadlineISO: parsed ? toISODate(parsed) : extras.deadlineISO || "",
    why: extras.why || "",
    savingsPercent: extras.savingsPercent || "",
    alliance: extras.alliance || "",
    statement: stripSignature(saved.statement || ""),
    signedName: signature?.name || "",
    signedOn: signedDate ? toISODate(signedDate) : "",
    formulaSigned: Boolean(saved.selfConfidenceFormula) || Boolean(extras.formulaSigned),
  };
}

/* ------------------------------------------------------------------ */
/* Drafts from a voice coach                                            */
/* ------------------------------------------------------------------ */

/** Answers a voice coach collected out loud, waiting for the person to read and sign. */
export interface CoachAimDraft {
  what?: string;
  quantity?: string;
  byWhen?: string;
  why?: string;
  exchange?: string;
  plan?: string;
  alliance?: string;
}

const COACH_DRAFT_KEY = "emma:chief-aim-draft";
export const COACH_DRAFT_EVENT = "emma:chief-aim-draft";

/** Hands a coach's draft to the dashboard, which opens the builder with it. */
export function offerCoachAimDraft(draft: CoachAimDraft) {
  try {
    sessionStorage.setItem(COACH_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Without storage the event below still reaches a dashboard that is already open.
  }
  window.dispatchEvent(new CustomEvent(COACH_DRAFT_EVENT, { detail: draft }));
}

/** Reads a waiting coach draft once, clearing it. */
export function takeCoachAimDraft(): CoachAimDraft | null {
  try {
    const raw = sessionStorage.getItem(COACH_DRAFT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(COACH_DRAFT_KEY);
    return JSON.parse(raw) as CoachAimDraft;
  } catch {
    return null;
  }
}

const filled = (value: string | undefined, fallback: string) => (value && value.trim() ? value.trim() : fallback);

/**
 * Keeps the coach's answers that have no column (why, alliance, the date behind the deadline)
 * on this device, where the builder reads them. Call once, when the draft arrives.
 */
export function storeCoachAimExtras(coach: CoachAimDraft, userId?: string | null) {
  const parsed = coach.byWhen ? parseDeadline(coach.byWhen) : null;
  const extras = loadDraftExtras(userId);
  try {
    localStorage.setItem(
      extrasKey(userId),
      JSON.stringify({
        ...extras,
        why: filled(coach.why, extras.why ?? ""),
        alliance: filled(coach.alliance, extras.alliance ?? ""),
        deadlineISO: parsed ? toISODate(parsed) : coach.byWhen ? "" : extras.deadlineISO ?? "",
        formulaSigned: false,
      }),
    );
  } catch {
    // Storage unavailable: the why and alliance can be typed in the builder.
  }
}

/**
 * Lays a coach's draft over the saved aim for the builder. The deadline is normalized to the
 * stored date format, and the old statement is dropped so the builder composes a new one to sign.
 */
export function applyCoachAimDraft<T extends ChiefAimCore & { quantity?: string | null; statement?: string | null }>(
  saved: T,
  coach: CoachAimDraft,
): T {
  const parsed = coach.byWhen ? parseDeadline(coach.byWhen) : null;
  return {
    ...saved,
    what: filled(coach.what, saved.what),
    quantity: filled(coach.quantity, saved.quantity ?? ""),
    byWhen: parsed ? formatDeadline(toISODate(parsed)) : filled(coach.byWhen, saved.byWhen),
    exchange: filled(coach.exchange, saved.exchange),
    plan: filled(coach.plan, saved.plan),
    statement: "",
  };
}
