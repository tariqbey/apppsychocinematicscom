import { useState, useCallback, useEffect, useMemo } from "react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Header } from "@/components/layout/Header";
import { LandingPage } from "@/components/landing/LandingPage";
import { ProductionStatus } from "@/components/dashboard/ProductionStatus";
import { DailyRitualChecklist } from "@/components/dashboard/DailyRitualChecklist";
import { ChiefAimAnthemCard } from "@/components/dashboard/ChiefAimAnthemCard";
import { StreakBanner } from "@/components/dashboard/StreakBanner";
import { CutResetModal } from "@/components/dashboard/CutResetModal";
import { TheaterView } from "@/components/theater/TheaterView";
import { EditBay } from "@/components/studio/EditBay";
import { DailyScorecard } from "@/components/scorecard/DailyScorecard";
import { ChiefAimWizard } from "@/components/chief-aim/ChiefAimWizard";
import {
  COACH_DRAFT_EVENT,
  type ChiefAimSavePayload,
  type CoachAimDraft,
  applyCoachAimDraft,
  buildDraft,
  composeStatement,
  loadDraftExtras,
  parseDeadline,
  readSignature,
  signStatement,
  storeCoachAimExtras,
  takeCoachAimDraft,
  toISODate,
} from "@/lib/chiefAim";
import { ChiefAimAdjustDialog } from "@/components/chief-aim/ChiefAimAdjustDialog";
import { MindMovieScriptWizard, TimelineExportData } from "@/components/mind-movie/MindMovieScriptWizard";
import { MovieVault } from "@/components/mind-movie/MovieVault";
import { StoryboardWizard } from "@/components/storyboard/StoryboardWizard";
import { DirectorsJournal } from "@/components/journal/DirectorsJournal";
import { AuthModal } from "@/components/auth/AuthModal";
import { OnboardingModal, useOnboarding } from "@/components/onboarding/OnboardingModal";
import { ActiveEpisodeBanner } from "@/components/episodes/ActiveEpisodeBanner";
import { EpisodeWizard } from "@/components/episodes/EpisodeWizard";
import { EpisodeCharacterDashboard } from "@/components/dashboard/EpisodeCharacterDashboard";
import { useAuth } from "@/hooks/useAuth";
import { useUserProfile } from "@/hooks/useUserProfile";
import { useActivityStreak } from "@/hooks/useActivityStreak";
import { useGamification } from "@/hooks/useGamification";
import { useMindMovies, MindMovie } from "@/hooks/useMindMovies";
import { useEpisodes } from "@/hooks/useEpisodes";
import { supabase } from "@/integrations/supabase/client";
import { useRitualProgress } from "@/hooks/useRitualProgress";
import { Loader2, Sparkles, Clapperboard, Zap, MessageSquareHeart, FileText, Wand2, FolderOpen, BookOpen, Target, User2, Music, XCircle, Flame, Film, ListTodo } from "lucide-react";
import { ModuleCard } from "@/components/dashboard/ModuleCard";
import { Button } from "@/components/ui/button";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { toast } from "sonner";
// DirectorRadioCard is now inside MusicStudioModule
import { FeaturedArtistBanner } from "@/components/dashboard/FeaturedArtistBanner";
import { TestimonialSubmissionDialog } from "@/components/testimonials/TestimonialSubmissionDialog";
import { EnableNotificationsBanner } from "@/components/notifications/EnableNotificationsBanner";
import { DirectorBanner } from "@/components/dashboard/DirectorBanner";
import { MovieStudioModule } from "@/components/dashboard/MovieStudioModule";
import { MusicStudioModule } from "@/components/dashboard/MusicStudioModule";
import { ChiefAimCountdown } from "@/components/dashboard/ChiefAimCountdown";
import { DashboardEpisodeTracker } from "@/components/dashboard/DashboardEpisodeTracker";
import { WeeklyCalendarStrip } from "@/components/dashboard/WeeklyCalendarStrip";
// DefiniteChiefAimCard is accessed via ScriptReviewModal in DailyRitualChecklist

// Bump this version whenever the dashboard layout hierarchy changes.
// It's used as a React key to force a full re-mount of the dashboard section.
const LAYOUT_VERSION = 2;


// Custom module icons
import iconChiefAim from "@/assets/icons/icon-chief-aim.png";
import iconCharacter from "@/assets/icons/icon-character.png";
import iconMindMovie from "@/assets/icons/icon-mind-movie.png";
import iconEditBay from "@/assets/icons/icon-edit-bay.png";
import iconJournal from "@/assets/icons/icon-journal.png";
import iconActions from "@/assets/icons/icon-actions.png";
import iconSoundtrack from "@/assets/icons/icon-soundtrack.png";

const Index = () => {
  useDocumentTitle("Director's OS | Psycho-Cinematics");
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showTheater, setShowTheater] = useState(() => {
    // Restore theater if it was unexpectedly closed (e.g., component remount)
    const wasOpen = sessionStorage.getItem('theater_open') === 'true';
    const openedAt = parseInt(sessionStorage.getItem('theater_opened_at') || '0', 10);
    const now = Date.now();
    const tenMinutes = 10 * 60 * 1000;
    if (wasOpen && openedAt && (now - openedAt) < tenMinutes) {
      console.log('[Index] Restoring theater state from session');
      return true;
    }
    return false;
  });
  const [showEditBay, setShowEditBay] = useState(false);
  const [showScorecard, setShowScorecard] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showChiefAimWizard, setShowChiefAimWizard] = useState(false);
  const [showChiefAimAdjust, setShowChiefAimAdjust] = useState(false);
  const [coachAimDraft, setCoachAimDraft] = useState<CoachAimDraft | null>(null);
  const [showMindMovieWizard, setShowMindMovieWizard] = useState(false);
  const [showMovieVault, setShowMovieVault] = useState(false);
  const [selectedMovieId, setSelectedMovieId] = useState<string | undefined>();
  const [editBayInitialPrompt, setEditBayInitialPrompt] = useState<string | undefined>();
  const [editBaySceneContext, setEditBaySceneContext] = useState<{
    sceneOrder: number;
    sceneTitle: string;
    movieId?: string;
  } | undefined>();
  const [timelineExportData, setTimelineExportData] = useState<TimelineExportData | undefined>();
  const [showJournal, setShowJournal] = useState(false);
  const [showCutReset, setShowCutReset] = useState(false);
  const [transformationDataForWizard, setTransformationDataForWizard] = useState<{
    analysis: unknown;
    chiefAim: { what: string | null; byWhen: string | null; exchange: string | null; plan: string | null };
  } | null>(null);
  const { user, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading, updateProfile } = useUserProfile();
  const { refreshData, checkAndAwardBadges } = useGamification();
  const { showOnboarding, completeOnboarding, closeOnboarding } = useOnboarding(user?.id);
  const { createNewMovie } = useMindMovies();
  const { activeEpisode, loading: episodesLoading, updateEpisode } = useEpisodes();
  const { currentStreak, bestStreak, lastActivityDate, daysInactive } = useActivityStreak();
  const [showEpisodeWizard, setShowEpisodeWizard] = useState(false);
  const [showTestimonialDialog, setShowTestimonialDialog] = useState(false);
  const [showStoryboardWizard, setShowStoryboardWizard] = useState(false);
  const [showDailyRitual, setShowDailyRitual] = useState(false);
  const [returnToRitualAfterClose, setReturnToRitualAfterClose] = useState(false);
  const { completedCount, totalRituals, ritualProgress, refresh: refreshRitualProgress } = useRitualProgress();
  const [episodeForMovie, setEpisodeForMovie] = useState<{
    id: string;
    title: string;
    objective: string;
    deadline: string;
    alignment_score?: number | null;
  } | null>(null);

  // Theater state persistence - prevents losing the theater if component remounts
  useEffect(() => {
    if (showTheater) {
      console.log('[Index] Theater opened - persisting state');
      sessionStorage.setItem('theater_open', 'true');
      sessionStorage.setItem('theater_opened_at', Date.now().toString());
    } else {
      console.log('[Index] Theater closed - clearing persistence');
      sessionStorage.removeItem('theater_open');
      sessionStorage.removeItem('theater_opened_at');
    }
  }, [showTheater]);

  const handleCreateNewMovie = useCallback(async () => {
    const movie = await createNewMovie();
    if (movie) {
      setSelectedMovieId(movie.id);
      setShowMovieVault(false);
      setShowMindMovieWizard(true);
    }
  }, [createNewMovie]);

  const handleSelectMovie = useCallback((movie: MindMovie) => {
    setSelectedMovieId(movie.id);
    setShowMovieVault(false);
    setShowMindMovieWizard(true);
  }, []);

  const handleScorecardSuccess = useCallback(async () => {
    await refreshData();
    await checkAndAwardBadges();
  }, [refreshData, checkAndAwardBadges]);

  const handleAddToTimeline = useCallback((data: TimelineExportData) => {
    setTimelineExportData(data);
    setShowMindMovieWizard(false);
    setEpisodeForMovie(null);
    setShowEditBay(true);
  }, []);

  // Handler for creating episode mini movies
  const handleCreateEpisodeMovie = useCallback(async () => {
    if (!activeEpisode) return;
    
    const movie = await createNewMovie();
    if (movie) {
      setEpisodeForMovie({
        id: activeEpisode.id,
        title: activeEpisode.title,
        objective: activeEpisode.objective,
        deadline: activeEpisode.deadline,
        alignment_score: activeEpisode.alignment_score,
      });
      setSelectedMovieId(movie.id);
      setShowMovieVault(false);
      setShowMindMovieWizard(true);
    }
  }, [activeEpisode, createNewMovie]);

  // Handler for linking episode movie to episode
  const handleEpisodeMovieCreated = useCallback(async (scriptId: string) => {
    if (!episodeForMovie) return;
    
    await updateEpisode(episodeForMovie.id, {
      mind_movie_script_id: scriptId,
    });
    setEpisodeForMovie(null);
  }, [episodeForMovie, updateEpisode]);

  const handleSaveChiefAim = useCallback(async (aim: ChiefAimSavePayload) => {
    const updates: Parameters<typeof updateProfile>[0] = {
      chief_aim_what: aim.what,
      chief_aim_by_when: aim.byWhen,
      chief_aim_exchange: aim.exchange,
      chief_aim_plan: aim.plan,
    };

    if (aim.statement !== undefined) {
      // Saved from the builder: the signed statement comes with it.
      updates.chief_aim_written_statement = aim.statement;
      updates.chief_aim_definite_quantity = aim.quantity ?? null;
      updates.chief_aim_self_confidence_formula = aim.selfConfidenceFormula ?? null;
    } else if (profile?.chief_aim_written_statement) {
      // Changed elsewhere (Adjust with AI): rewrite the statement so the daily
      // reading never shows the old aim, and keep the signature on it.
      const signature = readSignature(profile.chief_aim_written_statement);
      const draft = buildDraft(
        { ...aim, quantity: profile.chief_aim_definite_quantity },
        loadDraftExtras(user?.id),
      );
      const signedOn = signature?.date ? parseDeadline(signature.date) : null;
      updates.chief_aim_written_statement = signStatement(
        composeStatement(draft),
        signature?.name || "",
        signedOn ? toISODate(signedOn) : "",
      );
    }

    await updateProfile(updates);
  }, [updateProfile, profile?.chief_aim_written_statement, profile?.chief_aim_definite_quantity, user?.id]);

  // Use profile data - empty values for new users
  const chiefAim = {
    what: profile?.chief_aim_what || "",
    byWhen: profile?.chief_aim_by_when || "",
    exchange: profile?.chief_aim_exchange || "",
    plan: profile?.chief_aim_plan || "",
  };

  const currentAct = profile?.current_act || "Act I: The Director Emerges";
  const dayNumber = profile?.day_number || 1;

  // Phase progress checks
  const chiefAimForBuilder = useMemo(() => {
    const saved = {
      what: profile?.chief_aim_what || "",
      byWhen: profile?.chief_aim_by_when || "",
      exchange: profile?.chief_aim_exchange || "",
      plan: profile?.chief_aim_plan || "",
      quantity: profile?.chief_aim_definite_quantity,
      statement: profile?.chief_aim_written_statement,
      selfConfidenceFormula: profile?.chief_aim_self_confidence_formula,
    };
    // A draft Emma took down out loud is laid over the saved aim; nothing is stored until it is signed.
    return coachAimDraft ? applyCoachAimDraft(saved, coachAimDraft) : saved;
  }, [
    coachAimDraft,
    profile?.chief_aim_what,
    profile?.chief_aim_by_when,
    profile?.chief_aim_exchange,
    profile?.chief_aim_plan,
    profile?.chief_aim_definite_quantity,
    profile?.chief_aim_written_statement,
    profile?.chief_aim_self_confidence_formula,
  ]);

  const chiefAimComplete = Boolean(
    profile?.chief_aim_what && 
    profile?.chief_aim_by_when && 
    profile?.chief_aim_exchange && 
    profile?.chief_aim_plan
  );

  // Emma (the voice coach) can hand over an aim she took down out loud: open the builder with it.
  useEffect(() => {
    if (authLoading || !user) return;
    const open = () => {
      const draft = takeCoachAimDraft();
      if (!draft) return;
      storeCoachAimExtras(draft, user.id);
      setCoachAimDraft(draft);
      setShowChiefAimWizard(true);
    };
    open();
    window.addEventListener(COACH_DRAFT_EVENT, open);
    return () => window.removeEventListener(COACH_DRAFT_EVENT, open);
  }, [authLoading, user]);

  // Check for openWizard URL parameter (from Character Builder)
  useEffect(() => {
    const openWizardFromCharacter = async () => {
      if (searchParams.get("openWizard") !== "true") return;

      // Wait until auth has fully resolved.
      if (authLoading) return;

      // If the user isn't signed in, the landing page will render; still show a helpful message.
      if (!user) {
        toast.error("Please sign in to create your transformation script.");
        return;
      }

      // Pull transformation payload from sessionStorage (set by CharacterTransformationCoach).
      const storedAnalysis = sessionStorage.getItem("transformationAnalysis");
      const storedChiefAim = sessionStorage.getItem("chiefAimForScript");

      if (!storedAnalysis || !storedChiefAim) {
        // Clear the URL param so we don't keep retrying on every render.
        setSearchParams({});
        toast.error("Couldn't find your transformation data. Go back to Character → Transform and click the button again.");
        return;
      }

      let transformationData: { analysis: unknown; chiefAim: { what: string | null; byWhen: string | null; exchange: string | null; plan: string | null } } | null = null;
      try {
        const analysis = JSON.parse(storedAnalysis);
        const chiefAimData = JSON.parse(storedChiefAim);
        transformationData = { analysis, chiefAim: chiefAimData };
      } catch (e) {
        console.error("Failed to parse transformation data:", e);
        setSearchParams({});
        toast.error("Your transformation data was corrupted. Please click the button again.");
        return;
      }

      // Clear session storage once we've successfully parsed it.
      sessionStorage.removeItem("transformationAnalysis");
      sessionStorage.removeItem("chiefAimForScript");

      // Clear the URL parameter so refreshes don't keep re-opening.
      setSearchParams({});

      // Set transformation data BEFORE creating movie.
      setTransformationDataForWizard(transformationData);

      try {
        const movie = await createNewMovie();
        if (movie) {
          setSelectedMovieId(movie.id);
          setShowMovieVault(false);
          setShowMindMovieWizard(true);
          toast.success("Mind Movie Wizard opened with your transformation data!");
        } else {
          toast.error("Failed to create Mind Movie. Please try again from the Movie Vault.");
        }
      } catch (error) {
        console.error("Error creating movie from transformation:", error);
        toast.error("An error occurred. Please try again.");
      }
    };

    openWizardFromCharacter();
  }, [searchParams, user, authLoading, setSearchParams, createNewMovie]);

  // Check for openTheater URL parameter (used by Ava, the in-app assistant)
  useEffect(() => {
    if (searchParams.get("openTheater") !== "true") return;
    if (authLoading || !user) return;
    setSearchParams({});
    setShowTheater(true);
  }, [searchParams, user, authLoading, setSearchParams]);

  // Check for openJournal URL parameter (from Challenges page)
  useEffect(() => {
    if (searchParams.get("openJournal") !== "true") return;
    if (authLoading) return;
    if (!user) return;

    // Clear the URL param and open journal
    setSearchParams({});
    setShowJournal(true);

    // Check for challenge context in sessionStorage
    const challengeContext = sessionStorage.getItem("adversityChallengeForJournal");
    if (challengeContext) {
      try {
        const context = JSON.parse(challengeContext);
        toast.info(`Reflecting on: ${context.trait} challenge`);
      } catch {
        // Ignore parsing errors
      }
    }
  }, [searchParams, user, authLoading, setSearchParams]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-12 h-12 text-gold animate-spin mx-auto mb-4" />
          <p className="text-muted-foreground">Loading the studio...</p>
        </div>
      </div>
    );
  }

  // Show landing page for unauthenticated users
  if (!user) {
    return <LandingPage onLogin={() => setShowAuthModal(true)} />;
  }

  return (
    <div className="min-h-screen bg-background spotlight film-grain overflow-x-hidden w-full max-w-[100vw]">
      <Header />

      {/* Main Content */}
      <main key={`dashboard-layout-v${LAYOUT_VERSION}`} className="container mx-auto px-3 sm:px-4 pt-[calc(env(safe-area-inset-top)+5rem)] sm:pt-[calc(env(safe-area-inset-top)+6rem)] pb-28 sm:pb-32 overflow-x-hidden w-full">
        <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6">
          {/* ========== 1. DIRECTOR BANNER ========== */}
          <DirectorBanner 
            onOpenAIStudio={() => {
              setEditBayInitialPrompt(undefined);
              setEditBaySceneContext(undefined);
              setShowEditBay(true);
            }}
            className="animate-fade-in"
          />

          {/* ========== 2. ANIMATED FIRE/ICE COUNTDOWN ========== */}
          <ChiefAimCountdown
            byWhen={chiefAim.byWhen}
            whatSummary={chiefAim.what ? chiefAim.what.slice(0, 100) : undefined}
            className="animate-fade-in"
            streakStatus={
              !lastActivityDate ? (currentStreak > 0 ? 'warm' : 'frozen')
              : (() => {
                  const diffTime = new Date().getTime() - new Date(lastActivityDate).getTime();
                  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                  if (diffDays === 0) return 'hot' as const;
                  if (diffDays === 1) return 'warm' as const;
                  if (diffDays <= 3) return 'cold' as const;
                  return 'frozen' as const;
                })()
            }
          />

          {/* ========== 2b. STREAK BANNER (hot/cold) ========== */}
          <div className="animate-slide-up">
            <StreakBanner 
              streak={currentStreak} 
              bestStreak={bestStreak} 
              lastActiveDate={lastActivityDate} 
              daysInactive={daysInactive}
              onKutReset={() => setShowCutReset(true)} 
            />
          </div>

          {/* ========== 2c. WEEKLY CALENDAR ========== */}
          <WeeklyCalendarStrip />

          {/* ========== 3. PRODUCTION STATUS ========== */}
          <div className="animate-fade-in">
            <ProductionStatus currentAct={currentAct} dayNumber={dayNumber} />
          </div>

          {/* ========== 4. DAILY RITUAL MODULE CARD ========== */}
          <ModuleCard
            onClick={() => setShowDailyRitual(true)}
            icon={<Film className="w-7 h-7 text-gold" />}
            title="Daily Ritual"
            description="Your 5-scene daily transformation ritual • Morning to evening"
            actionText="Open Ritual"
            colorScheme="gold"
            tooltip="Your daily ritual is the foundation of transformation. Complete all 5 scenes daily."
            animationIndex={2}
            progress={ritualProgress}
            progressLabel={`${completedCount}/${totalRituals}`}
          />

          <DailyRitualChecklist
            isOpen={showDailyRitual}
            onOpenChange={setShowDailyRitual}
            onTheaterClick={() => {
              setReturnToRitualAfterClose(true);
              setShowTheater(true);
            }}
            onScorecardClick={() => setShowScorecard(true)}
            onEveningMindMovieClick={() => {
              setShowTheater(true);
            }}
            onJournalClick={() => {
              setReturnToRitualAfterClose(true);
              setShowJournal(true);
            }}
            onRitualProgressChange={refreshRitualProgress}
             chiefAim={chiefAim}
             chiefAimStatement={profile?.chief_aim_written_statement}
             chiefAimSongUrl={profile?.chief_aim_song_url}
             onEditChiefAim={() => setShowChiefAimWizard(true)}
             onAdjustChiefAim={() => setShowChiefAimAdjust(true)}
             onSongListened={async () => {
               if (!user) return;
               const today = new Date().toISOString().split('T')[0];
               
               const { data: existing } = await supabase
                 .from("daily_rituals")
                 .select("id, chief_aim_listened")
                 .eq("user_id", user.id)
                 .eq("ritual_date", today)
                 .maybeSingle();
               
               if (existing) {
                 if (!existing.chief_aim_listened) {
                   await supabase
                     .from("daily_rituals")
                     .update({ script_review: true, chief_aim_listened: true })
                     .eq("user_id", user.id)
                     .eq("ritual_date", today);
                 }
               } else {
                 await supabase
                   .from("daily_rituals")
                   .insert({
                     user_id: user.id,
                     ritual_date: today,
                     script_review: true,
                     chief_aim_listened: true,
                   });
               }
               toast.success("Chief Aim ritual complete! 🎵");
             }}
          />

          {/* ========== 5. CHIEF AIM ANTHEM (Definitive Aim) ========== */}
          <ChiefAimAnthemCard
            chiefAimSongUrl={profile?.chief_aim_song_url}
            chiefAimContext={chiefAim}
            onSongListened={async () => {
              if (!user) return;
              const today = new Date().toISOString().split('T')[0];
              
              const { data: existing } = await supabase
                .from("daily_rituals")
                .select("id, chief_aim_listened")
                .eq("user_id", user.id)
                .eq("ritual_date", today)
                .maybeSingle();
              
              if (existing) {
                if (!existing.chief_aim_listened) {
                  await supabase
                    .from("daily_rituals")
                    .update({ script_review: true, chief_aim_listened: true })
                    .eq("user_id", user.id)
                    .eq("ritual_date", today);
                }
              } else {
                await supabase
                  .from("daily_rituals")
                  .insert({
                    user_id: user.id,
                    ritual_date: today,
                    script_review: true,
                    chief_aim_listened: true,
                  });
              }
              toast.success("Chief Aim ritual complete! 🎵");
            }}
            className="animate-fade-in"
          />

          {/* ========== 6. ACTIVE EPISODE ========== */}
          <DashboardEpisodeTracker />
          {!activeEpisode && (
            <ModuleCard
              onClick={() => navigate("/episodes")}
              icon={<Zap className="w-7 h-7 text-amber-500" />}
              title="Episodes & Challenges"
              description="Tactical sprints • Active episodes • Adversity training • XP rewards"
              actionText="View Episodes"
              colorScheme="amber"
              tooltip="Create and manage episodes (short-term sprints), track active episodes, and train through adversity challenges."
              animationIndex={3}
            />
          )}

          {/* ========== 7. ACTION EXECUTION ========== */}
          <ModuleCard
            onClick={() => navigate("/actions")}
            iconImage={iconActions}
            icon={null}
            title="Action Execution"
            description="Your 3 daily priorities • Excuse tracking • Accountability analytics"
            actionText="Open Actions"
            colorScheme="primary"
            tooltip="Focus on just 3 priority tasks per day that move you toward your Chief Aim. Track your excuse patterns and build accountability."
            animationIndex={4}
          />

          {/* ========== 8. CHARACTER BUILDER ========== */}
          <ModuleCard
            onClick={() => navigate("/character")}
            iconImage={iconCharacter}
            icon={null}
            title="Character Builder"
            description="Discover your archetype • Create your hero • Daily trait scorecard"
            actionText="Build Character"
            colorScheme="cyan"
            tooltip="Discover your Director archetype, define required character traits, and track daily alignment. Build the identity needed to achieve your Chief Aim."
            animationIndex={5}
          />

          {/* ========== 8b. DIRECTOR'S JOURNAL ========== */}
          <ModuleCard
            onClick={() => setShowJournal(true)}
            iconImage={iconJournal}
            icon={null}
            title="Director's Journal"
            description="Record your journey • AI insights & accountability tracking"
            actionText="Open Journal"
            colorScheme="purple"
            tooltip="Record your experiences, breakthroughs, and challenges. Get AI-powered feedback on your progress and accountability reports to track your transformation journey."
            animationIndex={6}
          />

          {/* ========== 9. MOVIE STUDIO ========== */}
          <MovieStudioModule
            onOpenEditBay={() => {
              setEditBayInitialPrompt(undefined);
              setEditBaySceneContext(undefined);
              setShowEditBay(true);
            }}
            onOpenMovieVault={() => setShowMovieVault(true)}
            onOpenStoryboard={() => setShowStoryboardWizard(true)}
            className="animate-fade-in"
          />

          {/* ========== 10. MUSIC STUDIO (contains Director Radio + The Score) ========== */}
          <MusicStudioModule className="animate-fade-in" />

          {/* ========== 11. KUT! RESET ========== */}
          <ModuleCard
            onClick={() => setShowCutReset(true)}
            icon={<XCircle className="w-7 h-7 text-red-500" />}
            title="KUT! Reset"
            description="Pattern interrupt • Break old reactions • Return to character"
            actionText="KUT Now"
            colorScheme="red"
            tooltip="When old patterns show up, use the KUT technique to reset your nervous system and return to your Director's Chair."
            animationIndex={7}
          />

          {/* ========== 12. SHARE YOUR STORY ========== */}
          <ModuleCard
            onClick={() => setShowTestimonialDialog(true)}
            icon={<MessageSquareHeart className="w-7 h-7 text-emerald-400" />}
            title="Share Your Story"
            description="Record a testimonial • Inspire other directors • Get featured on the landing page"
            actionText="Share"
            colorScheme="emerald"
            animationIndex={8}
          />

          {/* ========== SECONDARY ========== */}

          {/* Push Notifications Banner */}
          <EnableNotificationsBanner className="animate-slide-up" />

          {/* FEATURED ARTIST BANNER */}
          <FeaturedArtistBanner />
        </div>
      </main>

      {/* CUT Reset Modal */}
      <CutResetModal
        isOpen={showCutReset}
        onClose={() => setShowCutReset(false)}
        onWatchMindMovie={() => {
          setShowCutReset(false);
          setShowTheater(true);
        }}
        chiefAim={chiefAim}
      />

      {/* Theater View */}
      {showTheater && (
        <TheaterView onClose={() => {
          setShowTheater(false);
          if (returnToRitualAfterClose) {
            setReturnToRitualAfterClose(false);
            refreshRitualProgress();
            setTimeout(() => setShowDailyRitual(true), 200);
          }
        }} />
      )}

      {/* Edit Bay */}
      {showEditBay && (
        <EditBay 
          onClose={() => {
            setShowEditBay(false);
            setEditBayInitialPrompt(undefined);
            setEditBaySceneContext(undefined);
            setTimelineExportData(undefined);
          }}
          initialPrompt={editBayInitialPrompt}
          timelineImportData={timelineExportData}
          sceneContext={editBaySceneContext ? {
            sceneOrder: editBaySceneContext.sceneOrder,
            sceneTitle: editBaySceneContext.sceneTitle,
            onImageSaved: async (imageUrl: string, sceneOrder: number) => {
              // Update the scene in the database
              if (editBaySceneContext.movieId) {
                try {
                  const { data: scriptData } = await supabase
                    .from("mind_movie_scripts")
                    .select("scenes")
                    .eq("id", editBaySceneContext.movieId)
                    .single();
                  
                  if (scriptData?.scenes && Array.isArray(scriptData.scenes)) {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const scenes = scriptData.scenes as any[];
                    const updatedScenes = scenes.map((scene: any) => 
                      scene.order === sceneOrder 
                        ? { ...scene, generatedImageUrl: imageUrl }
                        : scene
                    );
                    
                    await supabase
                      .from("mind_movie_scripts")
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      .update({ scenes: updatedScenes as any })
                      .eq("id", editBaySceneContext.movieId);
                    
                    toast.success(`Image saved to Scene ${sceneOrder}!`);
                    
                    // Reopen the wizard with the updated movie
                    setShowEditBay(false);
                    setEditBaySceneContext(undefined);
                    setEditBayInitialPrompt(undefined);
                    setSelectedMovieId(editBaySceneContext.movieId);
                    setShowMindMovieWizard(true);
                  }
                } catch (error) {
                  console.error("Error saving scene image:", error);
                  toast.error("Failed to save image to scene");
                }
              }
            },
          } : undefined}
        />
      )}

      {/* Scorecard */}
      {showScorecard && (
        <DailyScorecard 
          onClose={() => setShowScorecard(false)} 
          onSubmitSuccess={handleScorecardSuccess}
        />
      )}

      {/* Movie Vault */}
      <MovieVault
        isOpen={showMovieVault}
        onClose={() => setShowMovieVault(false)}
        onSelectMovie={handleSelectMovie}
        onCreateNew={handleCreateNewMovie}
      />

      {/* Mind Movie Script Wizard */}
      {showMindMovieWizard && (
        <MindMovieScriptWizard
          isOpen={showMindMovieWizard}
          onClose={() => {
            setShowMindMovieWizard(false);
            setSelectedMovieId(undefined);
            setTransformationDataForWizard(null);
            setEpisodeForMovie(null);
          }}
          chiefAim={transformationDataForWizard?.chiefAim ? {
            what: transformationDataForWizard.chiefAim.what || "",
            byWhen: transformationDataForWizard.chiefAim.byWhen || "",
            exchange: transformationDataForWizard.chiefAim.exchange || "",
            plan: transformationDataForWizard.chiefAim.plan || "",
          } : chiefAim}
          movieId={selectedMovieId}
          onOpenEditBay={(prompt, sceneContext) => {
            setEditBayInitialPrompt(prompt);
            setEditBaySceneContext(sceneContext ? {
              ...sceneContext,
              movieId: selectedMovieId,
            } : undefined);
            setShowEditBay(true);
            setShowMindMovieWizard(false);
            setEpisodeForMovie(null);
          }}
          onAddToTimeline={handleAddToTimeline}
          transformationAnalysis={transformationDataForWizard?.analysis}
          episodeMode={!!episodeForMovie}
          episode={episodeForMovie || undefined}
          onEpisodeMovieCreated={handleEpisodeMovieCreated}
        />
      )}

      {/* Chief Aim Wizard */}
      {showChiefAimWizard && (
        <ChiefAimWizard
          isOpen={showChiefAimWizard}
          onClose={() => {
            setShowChiefAimWizard(false);
            setCoachAimDraft(null);
          }}
          initialAim={chiefAimForBuilder}
          onSave={handleSaveChiefAim}
        />
      )}

      {/* Chief Aim Adjust Dialog */}
      <ChiefAimAdjustDialog
        isOpen={showChiefAimAdjust}
        onClose={() => setShowChiefAimAdjust(false)}
        currentAim={chiefAim}
        onSave={handleSaveChiefAim}
      />

      {/* Storyboard Wizard */}
      <StoryboardWizard
        isOpen={showStoryboardWizard}
        onClose={() => setShowStoryboardWizard(false)}
        chiefAim={chiefAim}
        onAddToTimeline={(scenes) => {
          setTimelineExportData({
            scenes: scenes.map(s => ({
              ...s,
              generatedImageUrl: s.generatedImageUrl || undefined,
              generatedVideoUrl: s.generatedVideoUrl || undefined,
            })),
            title: "Storyboard Export",
          });
          setShowStoryboardWizard(false);
          setShowEditBay(true);
        }}
      />

      {/* Director's Journal - lazy mounted to save memory on mobile */}
      {showJournal && (
        <DirectorsJournal
          isOpen={showJournal}
          onClose={() => {
            setShowJournal(false);
            if (returnToRitualAfterClose) {
              setReturnToRitualAfterClose(false);
              refreshRitualProgress();
              setTimeout(() => setShowDailyRitual(true), 200);
            }
          }}
        />
      )}

      {/* Auth Modal */}
      <AuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} />

      {/* First-time User Onboarding */}
      <OnboardingModal 
        isOpen={showOnboarding} 
        onClose={closeOnboarding}
        onComplete={completeOnboarding}
      />

      {/* Episode Wizard */}
      {showEpisodeWizard && (
        <EpisodeWizard onClose={() => setShowEpisodeWizard(false)} />
      )}

      {/* Testimonial Submission Dialog */}
      <TestimonialSubmissionDialog
        open={showTestimonialDialog}
        onOpenChange={setShowTestimonialDialog}
      />
    </div>
  );
};

export default Index;
