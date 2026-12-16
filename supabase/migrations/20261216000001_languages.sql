-- Languages without a hardcoded list (2026-12-16, the owner's requirement list §1).
--
-- 1. user_profiles.locale accepts any language code (the app discovers its languages from
--    app/src/locales/<code>/; the database must not hold a second list). New accounts get the
--    language the sign-up page was shown in (auth metadata `locale`), else Swedish.
-- 2. exercises.translations: the exercise's name (and description) in other languages,
--    { "<code>": { "name": "…", "description": "…" } }. `name` / `description` stay the Swedish
--    original. A reader picks: the chosen language → English → Swedish (never an empty text).
--    name_en becomes the English entry, read through a generated column so /api/v1 keeps it.
--
-- Down (run by hand to go back; no data is lost — the English names move back into name_en):
--   DROP VIEW public.active_exercises;
--   ALTER TABLE public.exercises ADD COLUMN name_en_old text;
--   UPDATE public.exercises SET name_en_old = translations->'en'->>'name';
--   ALTER TABLE public.exercises DROP COLUMN exercises_search, DROP COLUMN name_en;
--   ALTER TABLE public.exercises RENAME COLUMN name_en_old TO name_en;
--   ALTER TABLE public.exercises DROP COLUMN translations;
--   CREATE VIEW public.active_exercises WITH (security_invoker = true) AS SELECT * FROM public.exercises WHERE deleted_at IS NULL;
--   GRANT SELECT ON public.active_exercises TO authenticated, service_role;
--   UPDATE public.user_profiles SET locale = 'sv' WHERE locale NOT IN ('sv', 'en');
--   ALTER TABLE public.user_profiles DROP CONSTRAINT user_profiles_locale_check;
--   ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_locale_check CHECK (locale IN ('sv', 'en'));
--   (and restore handle_new_user from 20260818000001_auth_core.sql)

-- ── 1. profile language ────────────────────────────────────────────────────────────────────
ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS user_profiles_locale_check;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_locale_check CHECK (locale ~ '^[a-z]{2,3}$');
COMMENT ON COLUMN public.user_profiles.locale IS
  'The account''s UI language (ISO 639 code). The app''s languages are the folders in app/src/locales/; an unknown code falls back to English, then Swedish.';

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_locale text := lower(NULLIF(NEW.raw_user_meta_data->>'locale', ''));
BEGIN
  INSERT INTO public.user_profiles (id, display_name, email, locale)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'display_name', ''), split_part(NEW.email::text, '@', 1)),
    NEW.email,
    CASE WHEN v_locale ~ '^[a-z]{2,3}$' THEN v_locale ELSE 'sv' END
  );
  RETURN NEW;
END;
$$;

-- ── 2. exercise names in every language ────────────────────────────────────────────────────
ALTER TABLE public.exercises
  ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT exercises_translations_object CHECK (jsonb_typeof(translations) = 'object');
COMMENT ON COLUMN public.exercises.translations IS
  '{ "<language code>": { "name": text, "description"?: text } } — the exercise in other languages; name/description are the Swedish original. Written only by server/exercise/translations.ts.';

UPDATE public.exercises
SET translations = jsonb_build_object('en', jsonb_build_object('name', btrim(name_en)))
WHERE name_en IS NOT NULL AND btrim(name_en) <> '';

-- active_exercises is SELECT * over the table: it is rebuilt below with the new columns.
DROP VIEW public.active_exercises;
ALTER TABLE public.exercises DROP COLUMN name_en;
ALTER TABLE public.exercises
  ADD COLUMN name_en text GENERATED ALWAYS AS (translations->'en'->>'name') STORED;
COMMENT ON COLUMN public.exercises.name_en IS 'The English name — read-only mirror of translations.en.name (kept for /api/v1).';

-- One lowercase text with every name, for search in any language.
ALTER TABLE public.exercises
  ADD COLUMN exercises_search text GENERATED ALWAYS AS (
    lower(name || ' ' || slug || ' ' || COALESCE(jsonb_path_query_array(translations, '$.*.name')::text, ''))
  ) STORED;

CREATE VIEW public.active_exercises
WITH (security_invoker = true) AS
  SELECT * FROM public.exercises WHERE deleted_at IS NULL;
GRANT SELECT ON public.active_exercises TO authenticated, service_role;
