import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Flame,
  Loader2,
  Map as MapIcon,
  MessageCircle,
  Mic,
  MicOff,
  PenLine,
  RefreshCw,
  ScrollText,
  Send,
  Target,
  Wand2,
  X,
} from "lucide-react";
import { addDays, addMonths, addYears } from "date-fns";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { readOpenAITextStream } from "@/lib/sse";
import { cn } from "@/lib/utils";
import {
  type ChiefAimCore,
  type ChiefAimDraft,
  type ChiefAimSavePayload,
  type ChiefAimStepId,
  SELF_CONFIDENCE_FORMULA,
  allianceNames,
  buildDraft,
  checkDefiniteness,
  composeSignedFormula,
  composeStatement,
  daysUntil,
  formatDeadline,
  loadDraftExtras,
  saveDraftExtras,
  signStatement,
  toISODate,
} from "@/lib/chiefAim";

interface Message {
  role: "user" | "assistant";
  content: string;
}

export interface ChiefAimWizardProps {
  isOpen: boolean;
  onClose: () => void;
  initialAim: ChiefAimCore & {
    quantity?: string | null;
    statement?: string | null;
    selfConfidenceFormula?: string | null;
  };
  onSave: (aim: ChiefAimSavePayload) => Promise<void>;
}

interface StepConfig {
  id: ChiefAimStepId;
  label: string;
  icon: typeof Target;
  question: string;
  /** Hill's instruction for this step, in plain words. */
  guide: string;
}

const STEPS: StepConfig[] = [
  {
    id: "what",
    label: "The Aim",
    icon: Target,
    question: "What is the one thing you will have or become?",
    guide: "One aim, not a list. Say it as already decided. You cannot aim too high — but it must be definite.",
  },
  {
    id: "byWhen",
    label: "The Date",
    icon: Calendar,
    question: "On what day will it be done?",
    guide: "A date, not a season. Your countdown on the dashboard runs to this day.",
  },
  {
    id: "why",
    label: "The Why",
    icon: Flame,
    question: "Why do you want it?",
    guide: "Hill's formula is what, when, why and how. The why is what keeps you moving when the plan gets hard.",
  },
  {
    id: "exchange",
    label: "The Exchange",
    icon: ArrowRightLeft,
    question: "What will you give in return?",
    guide: "Nothing comes for nothing. Name the service you will render — the work, the hours, what you will give up.",
  },
  {
    id: "plan",
    label: "The Plan",
    icon: MapIcon,
    question: "How will you get there, and who is with you?",
    guide: "Write the plan down, one step per line. Then name your alliance: the few people who are for you. Keep the aim from everyone else.",
  },
  {
    id: "statement",
    label: "The Statement",
    icon: ScrollText,
    question: "Read it, make it yours, and sign it.",
    guide: "This is what you read aloud every night before sleep and every morning when you rise.",
  },
];

/** Fields the deployed AI helper knows how to sharpen. */
const AI_FIELDS: Partial<Record<ChiefAimStepId, keyof ChiefAimDraft>> = {
  what: "what",
  why: "why",
  exchange: "exchange",
  plan: "plan",
  statement: "statement",
};

/** Steps the coach function accepted before this builder; newer ones are sent without a step. */
const LEGACY_COACH_STEPS: ChiefAimStepId[] = ["what", "byWhen", "exchange", "plan"];

const DATE_PRESETS: { label: string; from: (now: Date) => Date }[] = [
  { label: "90 days", from: (now) => addDays(now, 90) },
  { label: "6 months", from: (now) => addMonths(now, 6) },
  { label: "1 year", from: (now) => addYears(now, 1) },
  { label: "3 years", from: (now) => addYears(now, 3) },
  { label: "5 years", from: (now) => addYears(now, 5) },
];

const COACH_OPENING =
  "I'm your Script Writer. Tell me where you're stuck — the aim itself, the date, what you'll give for it, or the plan — and I'll ask you the question that gets it definite.";

export const ChiefAimWizard = ({ isOpen, onClose, initialAim, onSave }: ChiefAimWizardProps) => {
  const [userId, setUserId] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [draft, setDraft] = useState<ChiefAimDraft>(() => buildDraft(initialAim));
  /** True once the statement holds the person's own wording, so it is never overwritten silently. */
  const [statementIsTheirs, setStatementIsTheirs] = useState(Boolean(initialAim.statement));
  const [answersChanged, setAnswersChanged] = useState(false);
  const [sharpening, setSharpening] = useState<ChiefAimStepId | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSigned, setIsSigned] = useState(false);
  const [showFormula, setShowFormula] = useState(false);
  const [showCoach, setShowCoach] = useState(false);
  const [messages, setMessages] = useState<Message[]>([{ role: "assistant", content: COACH_OPENING }]);
  const [coachInput, setCoachInput] = useState("");
  const [coachBusy, setCoachBusy] = useState(false);
  const [voiceField, setVoiceField] = useState<keyof ChiefAimDraft | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  const step = STEPS[stepIndex];
  const checks = useMemo(() => checkDefiniteness(draft), [draft]);
  const passedCount = checks.filter((check) => check.passed).length;

  // Load the saved aim (and this device's extra answers) each time the builder opens.
  useEffect(() => {
    if (!isOpen || wasOpen.current) {
      wasOpen.current = isOpen;
      return;
    }
    wasOpen.current = true;
    let cancelled = false;
    setStepIndex(0);
    setIsSigned(false);
    setAnswersChanged(false);
    setStatementIsTheirs(Boolean(initialAim.statement));
    setDraft(buildDraft(initialAim));
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      const id = data.session?.user?.id ?? null;
      setUserId(id);
      setDraft(buildDraft(initialAim, loadDraftExtras(id)));
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialAim]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [stepIndex, showCoach, isSigned]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const setField = useCallback(<K extends keyof ChiefAimDraft>(field: K, value: ChiefAimDraft[K]) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    if (field === "statement") setStatementIsTheirs(true);
    else if (field !== "signedName" && field !== "formulaSigned") setAnswersChanged(true);
  }, []);

  const voice = useVoiceInput({
    onTranscript: (transcript) => {
      if (!voiceField) return;
      setDraft((prev) => ({ ...prev, [voiceField]: `${String(prev[voiceField] || "")} ${transcript}`.trim() }));
      if (voiceField === "statement") setStatementIsTheirs(true);
      else setAnswersChanged(true);
    },
    onError: (error) => toast.error(error),
  });

  const toggleVoice = (field: keyof ChiefAimDraft) => {
    if (voice.isListening) {
      voice.stopListening();
      if (voiceField === field) {
        setVoiceField(null);
        return;
      }
    }
    setVoiceField(field);
    setTimeout(() => voice.startListening(), 100);
  };

  const goToStep = (index: number) => {
    if (voice.isListening) voice.stopListening();
    setVoiceField(null);
    const target = STEPS[index];
    if (target.id === "statement" && !statementIsTheirs) {
      setDraft((prev) => ({ ...prev, statement: composeStatement(prev) }));
    }
    setShowCoach(false);
    setStepIndex(index);
  };

  const rebuildStatement = () => {
    setDraft((prev) => ({ ...prev, statement: composeStatement(prev) }));
    setStatementIsTheirs(false);
    setAnswersChanged(false);
  };

  const setDeadline = (iso: string) => {
    setDraft((prev) => ({ ...prev, deadlineISO: iso, byWhen: formatDeadline(iso) }));
    setAnswersChanged(true);
  };

  const sharpen = async () => {
    const field = AI_FIELDS[step.id];
    if (!field) return;
    const value = String(draft[field] || "").trim();
    if (!value) {
      toast.error("Write your own words first — then I'll sharpen them.");
      return;
    }

    setSharpening(step.id);
    try {
      const { data, error } = await supabase.functions.invoke("enhance-chief-aim", {
        body: {
          field,
          userInput: value,
          fullAim: {
            what: draft.what,
            byWhen: draft.byWhen,
            exchange: draft.exchange,
            plan: draft.plan,
            why: draft.why,
            quantity: draft.quantity,
          },
        },
      });
      if (error) throw error;
      if (!data?.enhanced) throw new Error("No answer came back");
      setField(field, data.enhanced);
      toast.success(`${step.label} sharpened. Edit anything that doesn't sound like you.`);
    } catch (err) {
      console.error("Sharpen error:", err);
      toast.error("The AI couldn't sharpen that right now. Your words are unchanged.");
    } finally {
      setSharpening(null);
    }
  };

  const sendToCoach = async () => {
    const text = coachInput.trim();
    if (!text || coachBusy) return;

    const history: Message[] = [...messages, { role: "user", content: text }];
    setCoachInput("");
    setMessages(history);
    setCoachBusy(true);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        toast.error("Sign in again to talk to the Script Writer.");
        setMessages(messages);
        setCoachInput(text);
        return;
      }

      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chief-aim-assistant`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          // The opening line is ours, not the model's; send the real conversation only.
          messages: history.slice(1),
          currentStep: LEGACY_COACH_STEPS.includes(step.id) ? step.id : undefined,
          currentAim: { what: draft.what, byWhen: draft.byWhen, exchange: draft.exchange, plan: draft.plan },
        }),
      });

      if (!response.ok) {
        if (response.status === 429) throw new Error("Too many requests. Give it a moment.");
        if (response.status === 402) throw new Error("AI credits are used up.");
        throw new Error("The Script Writer didn't answer.");
      }

      let reply = "";
      setMessages([...history, { role: "assistant", content: "" }]);
      await readOpenAITextStream({
        response,
        onDelta: (delta) => {
          reply += delta;
          setMessages([...history, { role: "assistant", content: reply }]);
        },
      });
      if (!reply) throw new Error("The Script Writer didn't answer.");
    } catch (err) {
      console.error("Coach error:", err);
      toast.error(err instanceof Error ? err.message : "The Script Writer didn't answer.");
      setMessages(history);
    } finally {
      setCoachBusy(false);
    }
  };

  const missing = [
    !draft.what.trim() && "The Aim",
    !draft.byWhen.trim() && "The Date",
    !draft.exchange.trim() && "The Exchange",
    !draft.plan.trim() && "The Plan",
    !draft.statement.trim() && "The Statement",
  ].filter(Boolean) as string[];
  const canSign = missing.length === 0 && draft.signedName.trim().length > 1;

  const handleSign = async () => {
    if (!canSign) return;
    setIsSaving(true);
    const signedOn = toISODate(new Date());
    const signed: ChiefAimDraft = { ...draft, signedOn };
    try {
      await onSave({
        what: signed.what.trim(),
        byWhen: signed.byWhen.trim(),
        exchange: signed.exchange.trim(),
        plan: signed.plan.trim(),
        quantity: signed.quantity.trim(),
        statement: signStatement(signed.statement, signed.signedName, signedOn),
        selfConfidenceFormula: signed.formulaSigned ? composeSignedFormula(signed.signedName, signedOn) : null,
      });
      saveDraftExtras(userId, signed);
      setDraft(signed);
      setIsSigned(true);
    } catch (err) {
      console.error("Save error:", err);
      toast.error("It didn't save. Check your connection and sign again.");
    } finally {
      setIsSaving(false);
    }
  };

  const copyStatement = async () => {
    try {
      await navigator.clipboard.writeText(signStatement(draft.statement, draft.signedName, draft.signedOn));
      toast.success("Copied. Send it to your alliance.");
    } catch {
      toast.error("Couldn't copy. Select the text and copy it by hand.");
    }
  };

  if (!isOpen) return null;

  const StepIcon = step.icon;
  const days = daysUntil(draft.deadlineISO);
  const isLast = stepIndex === STEPS.length - 1;
  const stepHasAnswer: Record<ChiefAimStepId, boolean> = {
    what: Boolean(draft.what.trim()),
    byWhen: Boolean(draft.byWhen.trim()),
    why: Boolean(draft.why.trim()),
    exchange: Boolean(draft.exchange.trim()),
    plan: Boolean(draft.plan.trim()),
    statement: Boolean(draft.statement.trim() && draft.signedName.trim()),
  };

  const micButton = (field: keyof ChiefAimDraft) =>
    voice.isSupported && (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={voiceField === field && voice.isListening ? "Stop dictating" : "Dictate"}
        onClick={() => toggleVoice(field)}
        className={cn(
          "absolute right-2 top-2 h-10 w-10 rounded-full",
          voiceField === field && voice.isListening
            ? "bg-red-500/20 text-red-500 animate-pulse"
            : "bg-secondary/60 text-muted-foreground hover:text-foreground",
        )}
      >
        {voiceField === field && voice.isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
      </Button>
    );

  const answerBox = (field: keyof ChiefAimDraft, placeholder: string, minHeight = "min-h-[150px]") => (
    <div className="relative">
      <Textarea
        value={String(draft[field] || "")}
        onChange={(event) => setField(field, event.target.value as never)}
        placeholder={placeholder}
        className={cn(
          minHeight,
          "text-base sm:text-lg leading-relaxed resize-none pr-14",
          voiceField === field && voice.isListening && "border-red-500/50 bg-red-500/5",
        )}
      />
      {micButton(field)}
    </div>
  );

  const sharpenButton = AI_FIELDS[step.id] && (
    <Button
      type="button"
      variant="outline"
      onClick={sharpen}
      disabled={sharpening === step.id || !String(draft[AI_FIELDS[step.id]!] || "").trim()}
      className="gap-2 w-full sm:w-auto"
    >
      {sharpening === step.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
      Sharpen with AI
    </Button>
  );

  const renderStep = () => {
    switch (step.id) {
      case "what":
        return (
          <div className="space-y-5">
            {answerBox("what", "I will own and run a film studio that releases four features a year…")}
            <div className="space-y-2">
              <label htmlFor="aim-quantity" className="text-sm font-medium text-foreground">
                The exact measure
              </label>
              <Input
                id="aim-quantity"
                value={draft.quantity}
                onChange={(event) => setField("quantity", event.target.value)}
                placeholder="$250,000 a year · 10,000 paying members · Head of Production"
                className="h-12 text-base"
              />
              <p className="text-sm text-muted-foreground">
                The amount, number or title that tells you the day it is done.
              </p>
            </div>
            {sharpenButton}
          </div>
        );

      case "byWhen":
        return (
          <div className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="aim-date" className="text-sm font-medium text-foreground">
                The day it is done
              </label>
              <Input
                id="aim-date"
                type="date"
                value={draft.deadlineISO}
                min={toISODate(addDays(new Date(), 1))}
                onChange={(event) => setDeadline(event.target.value)}
                className="h-12 text-base"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {DATE_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDeadline(toISODate(preset.from(new Date())))}
                  className="border-gold/30 hover:bg-gold/10"
                >
                  {preset.label}
                </Button>
              ))}
            </div>
            {draft.deadlineISO && days !== null ? (
              <div className="p-4 rounded-xl bg-gold/10 border border-gold/30">
                <p className="font-display text-2xl text-gold">{draft.byWhen}</p>
                <p className="text-sm text-muted-foreground mt-1">
                  {days > 0
                    ? `${days.toLocaleString()} days from today.`
                    : "That day has passed. Pick the day it will be done."}
                </p>
              </div>
            ) : (
              draft.byWhen.trim() && (
                <p className="text-sm text-muted-foreground">
                  Your deadline now reads “{draft.byWhen}”. Pick the exact day so your countdown can run.
                </p>
              )
            )}
          </div>
        );

      case "why":
        return (
          <div className="space-y-5">
            {answerBox("why", "Because my family will never again depend on someone else's decision…")}
            {sharpenButton}
          </div>
        );

      case "exchange":
        return (
          <div className="space-y-5">
            {answerBox("exchange", "Two focused hours every morning before anything else, and the best work I am capable of…")}
            <div className="space-y-2">
              <label htmlFor="aim-savings" className="text-sm font-medium text-foreground">
                Share of what you earn that you will save <span className="text-muted-foreground">(optional)</span>
              </label>
              <div className="flex items-center gap-2">
                <Input
                  id="aim-savings"
                  inputMode="numeric"
                  value={draft.savingsPercent}
                  onChange={(event) => setField("savingsPercent", event.target.value.replace(/[^\d.]/g, "").slice(0, 4))}
                  placeholder="10"
                  className="h-12 w-24 text-base"
                />
                <span className="text-muted-foreground">% of all I earn</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Hill has you write a definite saving share into the statement itself.
              </p>
            </div>
            {sharpenButton}
          </div>
        );

      case "plan":
        return (
          <div className="space-y-5">
            {answerBox(
              "plan",
              "Finish the pilot script by the end of this month\nShoot the proof of concept in 30 days\nPitch five distributors",
              "min-h-[180px]",
            )}
            <p className="text-sm text-muted-foreground -mt-3">
              One step per line. Plans change — change them without hesitation; the aim stays.
            </p>
            <div className="space-y-2">
              <label htmlFor="aim-alliance" className="text-sm font-medium text-foreground">
                Your alliance
              </label>
              <Input
                id="aim-alliance"
                value={draft.alliance}
                onChange={(event) => setField("alliance", event.target.value)}
                placeholder="Names, separated by commas"
                className="h-12 text-base"
              />
              <p className="text-sm text-muted-foreground">
                {allianceNames(draft.alliance).length
                  ? "Give each of them a copy, and ask them to tell you daily that they know you will do it."
                  : "One to three people who are for you. Everyone else doesn't need to know."}
              </p>
            </div>
            {sharpenButton}
          </div>
        );

      case "statement":
        return (
          <div className="space-y-5">
            {missing.length > 1 || (missing.length === 1 && missing[0] !== "The Statement") ? (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-sm text-foreground">
                Still to write: {missing.filter((name) => name !== "The Statement").join(", ")}.
              </div>
            ) : null}

            {statementIsTheirs && answersChanged && (
              <div className="p-4 rounded-xl border border-gold/30 bg-gold/5 flex flex-col sm:flex-row sm:items-center gap-3">
                <p className="text-sm text-foreground flex-1">
                  You changed your answers. The statement below still has your earlier wording.
                </p>
                <Button type="button" variant="outline" size="sm" onClick={rebuildStatement} className="gap-2">
                  <RefreshCw className="w-4 h-4" />
                  Rebuild from my answers
                </Button>
              </div>
            )}

            {answerBox("statement", "Your statement appears here once the steps before it are written.", "min-h-[320px] font-script")}

            <div className="flex flex-col sm:flex-row gap-2">
              {sharpenButton}
              {statementIsTheirs && !answersChanged && (
                <Button type="button" variant="ghost" onClick={rebuildStatement} className="gap-2 w-full sm:w-auto">
                  <RefreshCw className="w-4 h-4" />
                  Rebuild from my answers
                </Button>
              )}
            </div>

            {/* Definiteness check */}
            <div className="p-4 rounded-xl bg-secondary/30 border border-border/40">
              <div className="flex items-baseline justify-between gap-3 mb-3">
                <h4 className="font-display text-lg">How definite is it?</h4>
                <span className={cn("text-sm font-medium", passedCount === checks.length ? "text-green-500" : "text-gold")}>
                  {passedCount} of {checks.length}
                </span>
              </div>
              <ul className="space-y-2">
                {checks.map((check) => (
                  <li key={check.id} className="flex items-start gap-3">
                    {check.passed ? (
                      <Check className="w-5 h-5 text-green-500 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className={cn("text-sm", check.passed ? "text-foreground" : "text-foreground font-medium")}>
                        {check.label}
                      </p>
                      {!check.passed && (
                        <button
                          type="button"
                          onClick={() => goToStep(STEPS.findIndex((item) => item.id === check.step))}
                          className="text-sm text-gold text-left underline underline-offset-2 mt-0.5"
                        >
                          {check.fix}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* Self-Confidence Formula */}
            <div className="p-4 rounded-xl bg-secondary/30 border border-border/40 space-y-3">
              <div className="flex items-start gap-3">
                <Checkbox
                  id="aim-formula"
                  checked={draft.formulaSigned}
                  onCheckedChange={(checked) => setField("formulaSigned", checked === true)}
                  className="mt-0.5 shrink-0"
                />
                <label htmlFor="aim-formula" className="flex-1 text-sm text-foreground cursor-pointer">
                  I also sign the Self-Confidence Formula and will repeat it aloud once a day.
                </label>
              </div>
              <button
                type="button"
                onClick={() => setShowFormula((open) => !open)}
                className="text-sm text-gold underline underline-offset-2"
              >
                {showFormula ? "Hide the formula" : "Read the formula"}
              </button>
              {showFormula && (
                <ol className="space-y-3 text-sm text-foreground/90 leading-relaxed list-decimal pl-5">
                  {SELF_CONFIDENCE_FORMULA.map((line) => (
                    <li key={line.slice(0, 24)}>{line}</li>
                  ))}
                </ol>
              )}
            </div>

            {/* Signature */}
            <div className="space-y-2">
              <label htmlFor="aim-signature" className="text-sm font-medium text-foreground">
                Sign it
              </label>
              <Input
                id="aim-signature"
                value={draft.signedName}
                onChange={(event) => setField("signedName", event.target.value)}
                placeholder="Type your full name"
                autoComplete="name"
                className="h-14 text-xl font-script italic"
              />
              <p className="text-sm text-muted-foreground">
                Before you sign, be sure you intend to carry it out.
              </p>
            </div>
          </div>
        );
    }
  };

  /* ---------------------------- Signed screen ---------------------------- */

  if (isSigned) {
    const names = allianceNames(draft.alliance);
    return (
      <div className="fixed inset-0 z-50 bg-background animate-fade-in overflow-y-auto">
        <div className="max-w-2xl mx-auto px-4 pb-[calc(env(safe-area-inset-bottom)+24px)] pt-[calc(env(safe-area-inset-top)+24px)] space-y-6">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-full bg-gold/15 border border-gold/40 flex items-center justify-center">
              <PenLine className="w-7 h-7 text-gold" />
            </div>
            <h2 className="font-display text-3xl tracking-wide">It is written.</h2>
            <p className="text-muted-foreground">Now read it aloud, once, before you do anything else.</p>
          </div>

          <div className="p-5 sm:p-6 rounded-xl border border-gold/30 bg-gold/5">
            <p className="font-script text-base sm:text-lg leading-relaxed whitespace-pre-wrap text-foreground">
              {signStatement(draft.statement, draft.signedName, draft.signedOn)}
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="font-display text-xl">What to do with it</h3>
            <ol className="space-y-2 text-sm sm:text-base text-foreground/90 list-decimal pl-5 leading-relaxed">
              <li>Read it aloud tonight before you sleep and tomorrow when you rise. It is Scene 2 of your daily ritual.</li>
              <li>As you read, see yourself already in possession of it.</li>
              <li>
                {names.length
                  ? `Send a copy to ${names.join(", ")}. Ask them to tell you every day that they know you will do it.`
                  : "Choose one to three people who are for you and give them a copy."}
              </li>
              <li>Tell no one else.</li>
            </ol>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Button type="button" variant="outline" onClick={copyStatement} className="gap-2 flex-1 h-12">
              <Copy className="w-4 h-4" />
              Copy statement
            </Button>
            <Button type="button" onClick={onClose} className="flex-1 h-12 bg-gold hover:bg-gold/90 text-background">
              Done
            </Button>
          </div>
        </div>
      </div>
    );
  }

  /* ------------------------------- Builder ------------------------------- */

  return (
    <div className="fixed inset-0 z-50 bg-background animate-fade-in">
      <div className="h-full flex flex-col">
        {/* Header */}
        <div className="border-b border-border/50 pt-[env(safe-area-inset-top)]">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <h2 className="font-display text-xl tracking-wide truncate">Definite Chief Aim</h2>
              <p className="text-sm text-muted-foreground">
                Step {stepIndex + 1} of {STEPS.length} · {step.label}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowCoach((open) => !open)}
                className={cn("gap-1.5", showCoach && "bg-gold/20 border-gold/40")}
              >
                <MessageCircle className="w-4 h-4" />
                {showCoach ? "Back" : "Ask"}
              </Button>
              <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close" className="h-11 w-11 rounded-full">
                <X className="w-6 h-6" />
              </Button>
            </div>
          </div>

          {/* Progress: six equal segments, no sideways scrolling */}
          <div className="flex gap-1.5 px-4 pb-3">
            {STEPS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => goToStep(index)}
                aria-label={`${item.label}${stepHasAnswer[item.id] ? ", written" : ""}`}
                aria-current={index === stepIndex ? "step" : undefined}
                className="flex-1 py-2 group"
              >
                <span
                  className={cn(
                    "block h-1.5 rounded-full transition-colors",
                    index === stepIndex ? "bg-gold" : stepHasAnswer[item.id] ? "bg-gold/45" : "bg-secondary group-hover:bg-secondary/70",
                  )}
                />
              </button>
            ))}
          </div>
        </div>

        {showCoach ? (
          /* ------------------------------ Coach ------------------------------ */
          <>
            <div ref={bodyRef} className="flex-1 overflow-y-auto p-4">
              <div className="max-w-2xl mx-auto space-y-4">
                {messages.map((message, index) => (
                  <div
                    key={index}
                    className={cn(
                      "max-w-[88%] p-4 rounded-xl",
                      message.role === "user" ? "ml-auto bg-gold/20" : "mr-auto bg-secondary/50",
                    )}
                  >
                    {message.content ? (
                      <p className="whitespace-pre-wrap text-sm sm:text-base leading-relaxed">{message.content}</p>
                    ) : (
                      <Loader2 className="w-5 h-5 animate-spin text-gold" />
                    )}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>
            </div>
            <div className="p-4 border-t border-border/30 pb-[calc(env(safe-area-inset-bottom)+16px)]">
              <div className="max-w-2xl mx-auto flex gap-2">
                <Textarea
                  value={coachInput}
                  onChange={(event) => setCoachInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      sendToCoach();
                    }
                  }}
                  placeholder={`Ask about ${step.label.toLowerCase()}…`}
                  className="min-h-[56px] max-h-[120px] resize-none text-base"
                  disabled={coachBusy}
                />
                <Button
                  type="button"
                  onClick={sendToCoach}
                  disabled={!coachInput.trim() || coachBusy}
                  aria-label="Send"
                  className="self-end h-12 w-12 bg-gold hover:bg-gold/90 text-background shrink-0"
                >
                  {coachBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </Button>
              </div>
            </div>
          </>
        ) : (
          /* ------------------------------- Step ------------------------------- */
          <>
            <div ref={bodyRef} className="flex-1 overflow-y-auto p-4">
              <div className="max-w-2xl mx-auto">
                <div className="mb-5">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-gold/10 border border-gold/20 mb-3">
                    <StepIcon className="w-4 h-4 text-gold" />
                    <span className="text-sm font-medium text-gold">{step.label}</span>
                  </div>
                  <h3 className="font-display text-2xl sm:text-3xl leading-tight mb-2">{step.question}</h3>
                  <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">{step.guide}</p>
                </div>
                {voice.isListening && (
                  <p className="flex items-center gap-2 text-red-500 text-sm mb-3">
                    <span className="w-2 h-2 bg-red-500 rounded-full animate-ping" />
                    Listening — speak now
                  </p>
                )}
                {renderStep()}
              </div>
            </div>

            <div className="p-4 border-t border-border/30 bg-background pb-[calc(env(safe-area-inset-bottom)+16px)]">
              <div className="flex items-center max-w-2xl mx-auto gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => goToStep(stepIndex - 1)}
                  disabled={stepIndex === 0}
                  className="h-12 px-4"
                  aria-label="Previous step"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="hidden sm:inline ml-1">Back</span>
                </Button>
                {isLast ? (
                  <Button
                    type="button"
                    onClick={handleSign}
                    disabled={!canSign || isSaving}
                    className="flex-1 h-12 bg-gold hover:bg-gold/90 text-background gap-2"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <PenLine className="w-4 h-4" />}
                    Sign and lock it in
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={() => goToStep(stepIndex + 1)}
                    className="flex-1 h-12 bg-gold hover:bg-gold/90 text-background"
                  >
                    Next: {STEPS[stepIndex + 1].label}
                    <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
