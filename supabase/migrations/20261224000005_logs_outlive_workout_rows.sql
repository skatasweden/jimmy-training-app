-- 20261224000005_logs_outlive_workout_rows.sql
-- A workout can be changed after it was trained, and while it is being trained. Before: a set log
-- pointed at the workout's row with a foreign key. Replacing the rows without their ids (what an AI
-- sends), or removing an exercise, then had to write NULL into the logs of a completed session, which
-- set_logs_session_guard refuses (session_completed_immutable) - so the workout could not be changed.
-- In a session in progress, the next set of a row that was gone broke the same foreign key.
-- The id stays in the log as it was, like the copy in prescription_snapshot: a later edit of the
-- workout never changes what was logged. Nothing joins the two tables; exercise_id keeps its key.
-- Down (by hand): set the ids that no longer exist to NULL, then add the key and the index back.

ALTER TABLE public.set_logs DROP CONSTRAINT IF EXISTS set_logs_workout_exercise_id_fkey;

-- the index only served that key
DROP INDEX IF EXISTS public.set_logs_workout_exercise_id_idx;

COMMENT ON COLUMN public.set_logs.workout_exercise_id IS
  'The workout row the set was planned in, as it was when the session started (same id as in prescription_snapshot). Not a key: the row may have been removed since.';
