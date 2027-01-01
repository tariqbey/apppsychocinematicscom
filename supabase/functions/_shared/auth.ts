// Caller identity for edge functions. These functions run with verify_jwt = false,
// so each one has to check the caller itself; a function that skips this can be
// called by anyone on the internet with the project's public key.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

export interface Caller {
  userId: string;
  email?: string;
  // deno-lint-ignore no-explicit-any
  admin: any; // service-role client
  isAdmin: () => Promise<boolean>;
}

const json = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

/** Returns the signed-in caller, or a 401 Response to send back as it is. */
export async function requireUser(
  req: Request,
  cors: Record<string, string>,
): Promise<Caller | Response> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return json({ success: false, error: "Authentication required", code: "E1001" }, 401, cors);
  }

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: authHeader } },
  });

  // getClaims handles the ES256-signed tokens this backend issues. The anon key is
  // itself a JWT with no `sub`, so it is refused here.
  const token = authHeader.slice("Bearer ".length);
  const { data, error } = await userClient.auth.getClaims(token);
  const sub = data?.claims?.sub;
  if (error || !sub) {
    return json({ success: false, error: "Authentication failed", code: "E1001" }, 401, cors);
  }

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { persistSession: false },
  });

  let adminFlag: boolean | null = null;
  return {
    userId: sub as string,
    email: data?.claims?.email as string | undefined,
    admin,
    isAdmin: async () => {
      if (adminFlag === null) {
        const { data: role } = await admin
          .from("user_roles")
          .select("role")
          .eq("user_id", sub)
          .eq("role", "admin")
          .maybeSingle();
        adminFlag = !!role;
      }
      return adminFlag;
    },
  };
}

export function forbidden(cors: Record<string, string>, message = "Not allowed") {
  return json({ success: false, error: message, code: "E1002" }, 403, cors);
}
