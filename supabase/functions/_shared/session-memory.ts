// What a voice coach (Ava, Emma) already knows when a session opens: the activity streak,
// long-term memories, recent session summaries and a sample of the knowledge graph.
// Loaded with the user's own client, so RLS applies.

/** What Ava already knows when the session opens (loaded server-side, under the user's own RLS). */
export interface SessionMemory {
  daysInactive: number;
  currentStreak: number;
  bestStreak: number;
  lastActivity: string | null;
  streakState: "cold" | "hot" | "steady" | "new";
  daysSinceLastTalk: number | null;
  memories: string[];
  lastSessions: string[];
  graph: string[];
}

export function streakLine(m: SessionMemory, name: string): string {
  switch (m.streakState) {
    case "cold":
      return m.daysInactive > 0
        ? `COLD STREAK: ${name} hasn't done anything in the app for ${m.daysInactive} day${m.daysInactive === 1 ? "" : "s"} (last activity ${m.lastActivity ?? "unknown"}). Call it out in your opening, lovingly but straight: e.g. "You been gone ${m.daysInactive} days. Whose movie you been in?"`
        : `COLD STREAK: ${name}'s streak is at zero. Call it out in your opening and get them back on script.`;
    case "hot":
      return `HOT STREAK: ${name} is on a ${m.currentStreak}-day streak (best ever ${m.bestStreak}). Hype it in your opening: "${m.currentStreak} days straight, you on fire. Keep pushin'."`;
    case "new":
      return `${name} is new: no activity recorded yet. Welcome them in and get their first move going.`;
    default:
      return `Steady: ${m.currentStreak}-day streak, active recently.`;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadSessionMemory(client: any, userId: string): Promise<SessionMemory> {
  const memory: SessionMemory = {
    daysInactive: 0, currentStreak: 0, bestStreak: 0, lastActivity: null, streakState: "new",
    daysSinceLastTalk: null, memories: [], lastSessions: [], graph: [],
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [streak, mems, sessions, nodes, edges]: { data: any }[] = await Promise.all([
    client.rpc("calculate_activity_streak", { p_user_id: userId }),
    client.from("ava_memories").select("kind, content, importance, created_at").eq("user_id", userId)
      .neq("kind", "session_summary").order("importance", { ascending: false }).order("created_at", { ascending: false }).limit(40),
    client.from("ava_memories").select("content, created_at").eq("user_id", userId)
      .eq("kind", "session_summary").order("created_at", { ascending: false }).limit(3),
    client.from("kg_nodes").select("id, label, type").eq("user_id", userId).order("updated_at", { ascending: false }).limit(60),
    client.from("kg_edges").select("source_id, target_id, relation").eq("user_id", userId).order("created_at", { ascending: false }).limit(40),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ].map((p: PromiseLike<any>) => Promise.resolve(p).then((r) => r, () => ({ data: null }))));

  const row = Array.isArray(streak?.data) ? streak.data[0] : streak?.data;
  if (row) {
    memory.daysInactive = Number(row.days_inactive ?? 0);
    memory.currentStreak = Number(row.current_streak ?? 0);
    memory.bestStreak = Number(row.best_streak ?? 0);
    memory.lastActivity = row.last_activity_date ?? null;
    memory.streakState = !row.last_activity_date
      ? "new"
      : memory.daysInactive >= 2 || memory.currentStreak === 0
        ? "cold"
        : memory.currentStreak >= 3
          ? "hot"
          : "steady";
  }
  memory.memories = (mems?.data ?? []).map((m: { kind: string; content: string }) => `[${m.kind}] ${m.content}`);
  const sess = sessions?.data ?? [];
  memory.lastSessions = sess.map((s: { content: string; created_at: string }) => `${s.created_at.slice(0, 10)}: ${s.content}`);
  if (sess[0]) {
    memory.daysSinceLastTalk = Math.max(0, Math.floor((Date.now() - new Date(sess[0].created_at).getTime()) / 86400000));
  }
  const labels = new Map((nodes?.data ?? []).map((n: { id: string; label: string }) => [n.id, n.label]));
  const rels = (edges?.data ?? [])
    .filter((e: { source_id: string; target_id: string }) => labels.has(e.source_id) && labels.has(e.target_id))
    .map((e: { source_id: string; target_id: string; relation: string }) => `${labels.get(e.source_id)} ${e.relation} ${labels.get(e.target_id)}`);
  const lone = (nodes?.data ?? []).slice(0, 25).map((n: { label: string; type: string }) => `${n.label} (${n.type})`);
  memory.graph = [...rels.slice(0, 30), ...lone].slice(0, 50);
  return memory;
}
