-- Profiles: other users may see only the public card, never the whole row.
--
-- Before: the policy "Authenticated users can view profiles" (USING true) let any
-- signed-in user read every column of every profile, including the chief aim,
-- character description and reference photo.
-- After: the table is readable by its owner and by admins. Everything the
-- community pages show about other people comes from public_profiles, which
-- carries only the columns below.

CREATE OR REPLACE VIEW public.public_profiles
WITH (security_invoker = off) AS
SELECT
  user_id,
  display_name,
  avatar_url,
  current_streak,
  best_streak,
  show_on_leaderboard,
  bio,
  public_vision,
  cover_image_url,
  created_at,
  show_collaboration_info,
  CASE WHEN show_collaboration_info THEN skills END AS skills,
  CASE WHEN show_collaboration_info THEN looking_for END AS looking_for,
  CASE WHEN show_collaboration_info THEN can_offer END AS can_offer
FROM public.user_profiles;

REVOKE ALL ON public.public_profiles FROM anon, authenticated;
GRANT SELECT ON public.public_profiles TO authenticated;

DROP POLICY IF EXISTS "Authenticated users can view profiles" ON public.user_profiles;

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.user_profiles;
CREATE POLICY "Admins can view all profiles" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (public.is_admin(auth.uid()));
