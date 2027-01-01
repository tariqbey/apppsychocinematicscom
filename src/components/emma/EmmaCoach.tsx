import { useCallback, useEffect, useRef, useState } from "react";
import { useModalDialogOpen } from "@/hooks/useModalDialogOpen";
import { useLocation, useNavigate } from "react-router-dom";
import type { Conversation } from "@nuancelabs/js-sdk";
import { Button } from "@/components/ui/button";
import { ChevronDown, Loader2, Mic, MicOff, PhoneOff, Video, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AVA_DESTINATIONS, type AvaVisual } from "@/lib/ava/uiTools";
import { runEmmaTool } from "@/lib/emma/tools";
import { claimVoice, releaseVoice } from "@/lib/voiceSessionLock";

/**
 * Emma: the live video coach (Nuance Live). A button on every page opens a face-to-face
 * call. She holds the user to their Definite Chief Aim: talks through the aim and drafts
 * it into the builder, runs today's tasks, remembers what was said, and follows up.
 *
 * The call lives here at the app root, so it keeps going while she moves the user between
 * pages. The session token comes from the /api/nuance-token function; the API key
 * never reaches the browser. Her tools run in src/lib/emma/tools.ts.
 */

// Emma's token function runs on Vercel. The app is also served from other addresses
// (the Lovable-hosted domain), which have no /api of their own, so those call it by full URL.
const EMMA_TOKEN_URL = window.location.hostname.endsWith(".vercel.app")
  ? "/api/nuance-token"
  : "https://apppsychocinematicscom.vercel.app/api/nuance-token";

const HIDDEN_ON = ["/signup", "/reset-password"];

type Phase = "idle" | "connecting" | "preparing" | "live";

interface Line {
  role: "user" | "assistant";
  text: string;
}

function timeOfDay(): string {
  const hour = new Date().getHours();
  return hour < 5 ? "late night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 21 ? "evening" : "night";
}

function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

function Card({ visual, onClose }: { visual: AvaVisual; onClose: () => void }) {
  const lines = (visual.body ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <div className="relative rounded-xl border border-gold/25 bg-background/95 p-3">
      <button onClick={onClose} className="absolute top-2 right-2 text-muted-foreground hover:text-foreground" aria-label="Close card">
        <X className="w-4 h-4" />
      </button>
      <p className="pr-6 font-display text-base text-gold">{visual.title}</p>
      {lines.length > 0 && (
        <div className="mt-2 space-y-1 text-sm text-foreground/90 max-h-40 overflow-y-auto">
          {lines.map((line, i) =>
            line.startsWith("- ") || line.startsWith("• ") ? (
              <p key={i} className="pl-4 relative before:content-['•'] before:absolute before:left-0 before:text-gold">
                {line.slice(2)}
              </p>
            ) : (
              <p key={i}>{line}</p>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export function EmmaCoach() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const modalOpen = useModalDialogOpen();

  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [working, setWorking] = useState(false);
  const [emmaSpeaking, setEmmaSpeaking] = useState(false);
  const [lastLine, setLastLine] = useState<Line | null>(null);
  const [visual, setVisual] = useState<AvaVisual | null>(null);

  const conversationRef = useRef<Conversation | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const voiceIdRef = useRef(Symbol("emma"));
  const transcriptRef = useRef<Line[]>([]);
  const replyRef = useRef("");
  const openerRef = useRef("");
  const startFailureRef = useRef<string | null>(null);
  const pendingToolsRef = useRef(0);
  const userRef = useRef(user);
  userRef.current = user;
  const locationRef = useRef(location);
  locationRef.current = location;

  const currentPath = useCallback(() => `${locationRef.current.pathname}${locationRef.current.search}`, []);
  const pageLabel = useCallback(
    (path: string) => AVA_DESTINATIONS.find((d) => d.path === path.split("?")[0])?.label ?? path.split("?")[0],
    [],
  );

  const addLine = useCallback((line: Line) => {
    const text = line.text.trim();
    if (!text) return;
    transcriptRef.current = [...transcriptRef.current, { role: line.role, text }];
    setLastLine({ role: line.role, text });
  }, []);

  /** Turn the finished call into long-term memory, the same way Ava's sessions are saved. */
  const saveToMemory = useCallback(() => {
    const lines = transcriptRef.current;
    transcriptRef.current = [];
    if (!lines.some((l) => l.role === "user" && l.text.split(/\s+/).length >= 3)) return;
    void supabase.functions
      .invoke("ava-session-summary", { body: { transcript: lines.slice(-120) } })
      .then(() => window.dispatchEvent(new CustomEvent("ava:memory-changed")))
      .catch((e) => console.warn("[Emma] couldn't save session memory", e));
  }, []);

  /** Ends the call (if any) and resets the panel. Safe to call twice. */
  const stop = useCallback(() => {
    const conversation = conversationRef.current;
    conversationRef.current = null;
    releaseVoice(voiceIdRef.current);
    if (conversation) {
      saveToMemory();
      void conversation.disconnect().catch(() => undefined);
    }
    pendingToolsRef.current = 0;
    replyRef.current = "";
    setWorking(false);
    setEmmaSpeaking(false);
    setMuted(false);
    setPhase("idle");
  }, [saveToMemory]);

  const start = useCallback(async () => {
    const signedIn = userRef.current;
    if (!signedIn || conversationRef.current) return;
    claimVoice(voiceIdRef.current, stop);
    setError(null);
    setNotice(null);
    setLastLine(null);
    setVisual(null);
    transcriptRef.current = [];
    replyRef.current = "";
    startFailureRef.current = null;
    setPhase("connecting");

    try {
      const sdk = await import("@nuancelabs/js-sdk");
      const conversation = sdk.createNuanceConversation({
        // Asked for when the call starts, never on page load: a token is only good for a minute.
        token: async () => {
          const { data: auth } = await supabase.auth.getSession();
          const response = await fetch(EMMA_TOKEN_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.session?.access_token ?? ""}` },
            body: JSON.stringify({ currentPage: pageLabel(currentPath()), timeOfDay: timeOfDay() }),
          });
          const data = await response.json().catch(() => null);
          if (!response.ok || !data?.token) {
            startFailureRef.current = (data?.error as string | undefined) ?? "Emma couldn't start. Try again in a moment.";
            throw new Error(startFailureRef.current);
          }
          openerRef.current = typeof data.opener === "string" ? data.opener : "";
          return data.token as string;
        },
        // Voice only: the camera is never opened.
        mediaDevices: { cameraEnabled: false },
      });
      conversationRef.current = conversation;
      const isCurrent = () => conversationRef.current === conversation;

      conversation.onChange((event) => {
        if (!isCurrent()) return;
        switch (event.type) {
          case "avatar-preparing":
            // Only on the way in. If it fires again mid-call, keep her on screen.
            setPhase((current) => (current === "live" ? current : "preparing"));
            break;
          case "tracks-changed":
            try {
              if (videoRef.current) conversation.avatar.videoTrack?.attach(videoRef.current);
              if (audioRef.current) conversation.avatar.audioTrack?.attach(audioRef.current);
            } catch {
              // The call ended between the event and the attach.
            }
            break;
          case "avatar-presented":
            setPhase("live");
            setNotice(null);
            // The persona never speaks first; ask her to open.
            void conversation
              .sendInterfaceEvent({
                type: "response.create",
                response: { instructions: openerRef.current || "Greet them by name and ask one question that moves them toward their aim." },
              })
              .catch(() => undefined);
            break;
          case "speaking-changed":
            if (event.participant === "avatar") setEmmaSpeaking(event.isSpeaking);
            break;
          case "join-slow":
            setNotice("Still connecting. A VPN or privacy setting can block calls.");
            break;
          case "network-changed":
            setNotice(event.quality === "good" ? null : "Your connection is weak, so Emma may cut in and out.");
            break;
          case "media-failed":
            setNotice("Emma can't hear you: the microphone couldn't be opened. Allow the microphone for this site, then tap the mic.");
            setMuted(true);
            break;
          case "mic-silent-changed":
            setNotice(event.silent ? "Your microphone is on but no sound is coming through." : null);
            break;
          case "time-remaining":
            if (event.secondsRemaining <= 60) setNotice("About a minute left on this call.");
            break;
          case "session-ended": {
            const message =
              event.reason === "policy-violation" || event.reason === "age-check"
                ? event.message ?? "This conversation ended because something in it broke the service's rules."
                : event.reason === "time-limit"
                  ? "That's time. Call Emma back when you're ready."
                  : event.reason === "refused"
                    ? event.message ?? "Emma couldn't take the call right now. Try again in a moment."
                    : event.reason === "connection-lost"
                      ? "The connection dropped. Call Emma back to pick it up."
                      : null;
            stop();
            if (message) setError(message);
            break;
          }
        }
      });

      conversation.onInterfaceEvent((event) => {
        if (!isCurrent()) return;
        if (event.type === "session.output_transcript.delta") {
          replyRef.current += String(event.delta ?? "");
          setLastLine({ role: "assistant", text: replyRef.current.trim() });
        } else if (event.type === "session.output_audio.done") {
          addLine({ role: "assistant", text: replyRef.current });
          replyRef.current = "";
        } else if (event.type === "session.input_transcript.done") {
          addLine({ role: "user", text: String(event.transcript ?? "") });
        }
      });

      conversation.onToolCall(async (call) => {
        if (!isCurrent()) return;
        pendingToolsRef.current += 1;
        setWorking(true);
        const result = await runEmmaTool(signedIn.id, call.name, call.arguments ?? {}, {
          navigate: (path) => navigate(path),
          currentPath,
          showVisual: setVisual,
        });
        pendingToolsRef.current = Math.max(0, pendingToolsRef.current - 1);
        if (pendingToolsRef.current === 0) setWorking(false);
        // The builder fills the screen: get Emma's picture out of its way. She keeps talking.
        if (call.name === "draft_chief_aim" && result.success) setMinimized(true);
        // Every call must be answered, or Emma waits on it for the rest of the session.
        await conversation.sendToolResult(call.callId, result).catch((e) => console.warn("[Emma] tool result not sent", e));
      });

      await conversation.connect();
    } catch (e) {
      const sdk = await import("@nuancelabs/js-sdk").catch(() => null);
      let message = startFailureRef.current;
      if (!message && sdk) {
        if (e instanceof sdk.MediaAccessError) {
          message = "Emma needs your microphone. Allow it for this site and try again.";
        } else if (e instanceof sdk.ActiveSessionError) {
          message = "Emma is already on another call. End that one first.";
        } else if (e instanceof sdk.PolicyCurfewError) {
          message = "Emma is paused for this account for now. Try again later.";
        } else if (e instanceof sdk.MaintenanceError) {
          message = e.message;
        } else if (e instanceof sdk.WebRTCUnavailableError) {
          message = "This browser has calls turned off. Turn on WebRTC or use another browser.";
        } else if (e instanceof sdk.JoinTimeoutError) {
          message = "The call didn't connect. A VPN or privacy extension may be blocking it.";
        } else if (e instanceof sdk.ApiError) {
          message =
            e.code === "credits_spent"
              ? "Emma is out of talk time. Add credits on the Nuance platform's Billing page."
              : e.code === "capacity_unavailable" || e.code === "busy"
                ? "Emma is busy right now. Try again in a minute."
                : e.code === "concurrency_limit"
                  ? "Emma is already on another call. End that one first."
                  : null;
        }
      }
      console.warn("[Emma] couldn't start", e);
      stop();
      setError(message ?? "Emma couldn't start. Try again in a moment.");
    }
  }, [addLine, currentPath, navigate, pageLabel, stop]);

  // Hang up when the component goes away or the tab closes, so the call doesn't keep billing.
  useEffect(() => {
    const hangUp = () => stop();
    window.addEventListener("pagehide", hangUp);
    return () => {
      window.removeEventListener("pagehide", hangUp);
      hangUp();
    };
  }, [stop]);

  // Keep Emma aware of where the user is when they move around on their own.
  const lastPathRef = useRef(location.pathname);
  useEffect(() => {
    if (location.pathname === lastPathRef.current) return;
    lastPathRef.current = location.pathname;
    if (phase !== "live") return;
    void conversationRef.current?.append("thinking", `The user is now on the ${pageLabel(location.pathname)} page.`).catch(() => undefined);
  }, [location.pathname, pageLabel, phase]);

  const toggleMute = async () => {
    const conversation = conversationRef.current;
    if (!conversation || phase !== "live") return;
    try {
      if (muted) await conversation.user.unmuteAudio();
      else await conversation.user.muteAudio();
      setMuted(!muted);
    } catch (e) {
      console.warn("[Emma] couldn't change the microphone", e);
    }
  };

  const close = () => {
    stop();
    setVisual(null);
    setError(null);
    setNotice(null);
    setOpen(false);
    setMinimized(false);
  };

  if (!user || HIDDEN_ON.includes(location.pathname)) return null;
  // Idle, Emma is just a button: hide it under a modal, which would swallow the tap anyway.
  const showLauncher = !open && !modalOpen;

  const active = phase !== "idle";
  const statusText =
    phase === "connecting"
      ? "calling"
      : phase === "preparing"
        ? "getting ready"
        : phase === "live"
          ? working
            ? "on it"
            : emmaSpeaking
              ? "talking"
              : muted
                ? "you're muted"
                : "listening"
          : "off";

  return (
    <>
      <audio ref={audioRef} autoPlay className="hidden" />

      {showLauncher && (
        <button
          data-ava-panel
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
          className="fixed bottom-24 right-[6.25rem] sm:bottom-6 sm:right-[7.25rem] z-[60] flex items-center gap-2 rounded-full border border-gold/60 bg-black pl-3 pr-4 py-2.5 text-gold shadow-lg shadow-black/40 hover:scale-105 transition-transform"
          aria-label="Talk to Emma, your coach"
        >
          <Video className="w-4 h-4" />
          <span className="text-sm font-semibold">Emma</span>
        </button>
      )}

      {open && minimized && (
        <button
          data-ava-panel
          onClick={() => setMinimized(false)}
          className="fixed bottom-24 right-[6.25rem] sm:bottom-6 sm:right-[7.25rem] z-[61] flex items-center gap-2 rounded-full border border-gold bg-black pl-3 pr-4 py-2.5 text-gold shadow-lg shadow-black/40"
          aria-label="Show Emma"
        >
          <span className={`h-2.5 w-2.5 rounded-full ${active ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground"}`} />
          <span className="text-sm font-semibold">Emma · {statusText}</span>
        </button>
      )}

      {/* Kept mounted while open so the call and its video survive navigation and minimizing. */}
      {open && (
        <div
          data-ava-panel
          className={
            minimized
              ? "hidden"
              : "fixed inset-x-2 bottom-2 sm:inset-x-auto sm:right-6 sm:bottom-6 z-[61] sm:w-[380px] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-2xl border border-gold/30 bg-card shadow-2xl shadow-black/50"
          }
        >
          {/* Header, picture, words: stacked, so nothing ever sits on top of Emma's picture. */}
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <p className="text-[11px] uppercase tracking-widest text-gold">Emma · {statusText}</p>
            <div className="flex items-center gap-1">
              {active && (
                <button onClick={() => setMinimized(true)} className="rounded-full p-1.5 text-muted-foreground hover:text-foreground" aria-label="Minimize Emma">
                  <ChevronDown className="w-4 h-4" />
                </button>
              )}
              <button onClick={close} className="rounded-full p-1.5 text-muted-foreground hover:text-foreground" aria-label="Close Emma">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative w-full bg-black">
            {/* object-contain: the whole frame shows, including the AI label in the video. */}
            <video ref={videoRef} autoPlay playsInline className={`mx-auto max-h-[42dvh] w-full object-contain ${phase === "live" ? "" : "hidden"}`} />
            {phase !== "live" && (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 px-6 text-center">
                {active ? (
                  <>
                    <Loader2 className="h-7 w-7 animate-spin text-gold" />
                    <p className="text-sm text-muted-foreground">
                      {phase === "preparing" ? "Emma is getting ready. This can take up to half a minute." : "Calling Emma…"}
                    </p>
                  </>
                ) : (
                  <>
                    <Video className="h-7 w-7 text-gold" />
                    <p className="font-display text-lg text-foreground">Emma, your coach</p>
                    <p className="text-sm text-muted-foreground">
                      A live video call. She knows your Chief Aim and today's list, and she doesn't take excuses.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="space-y-3 p-3">
            {visual && <Card visual={visual} onClose={() => setVisual(null)} />}

            {lastLine && (
              <p className="text-xs text-muted-foreground line-clamp-3">
                <span className={lastLine.role === "user" ? "mr-1 uppercase" : "mr-1 uppercase text-gold/80"}>
                  {lastLine.role === "user" ? "You:" : "Emma:"}
                </span>
                {lastLine.text}
              </p>
            )}
            {notice && <p className="text-xs text-amber-300">{notice}</p>}
            {error && <p className="text-xs text-red-300">{error}</p>}

            <div className="flex items-center justify-center gap-2">
              {active ? (
                <>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={toggleMute}
                    disabled={phase !== "live"}
                    className="rounded-full h-11 w-11"
                    aria-label={muted ? "Unmute" : "Mute"}
                  >
                    {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </Button>
                  <Button variant="destructive" onClick={stop} className="gap-2 rounded-full px-5">
                    <PhoneOff className="w-4 h-4" /> End call
                  </Button>
                </>
              ) : (
                <Button variant="gold" onClick={() => void start()} className="gap-2 rounded-full px-5">
                  <Video className="w-4 h-4" /> {error ? "Try again" : "Call Emma"}
                </Button>
              )}
            </div>

            <p className="text-[11px] leading-snug text-muted-foreground/80">
              Emma is an AI coach and uses your microphone only, not your camera. She is not a crisis service: in an emergency
              call 911, or call or text 988.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
