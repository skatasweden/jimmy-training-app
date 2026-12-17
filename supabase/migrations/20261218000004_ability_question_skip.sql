-- Questions after a session: the person may skip a question without answering it (Erik 2026-12-17:
-- "jag vill ha en avböj-knapp"). 'skip' changes nothing and closes the question like any answer
-- (a skipped first max is not asked again within 30 days, like 'keep').
-- Rollback: ALTER the CHECK back to the list without 'skip' (after deleting the 'skip' rows).
ALTER TABLE public.ability_questions DROP CONSTRAINT IF EXISTS ability_questions_answer_check;
ALTER TABLE public.ability_questions ADD CONSTRAINT ability_questions_answer_check
  CHECK (answer IN ('update', 'keep', 'correct', 'heavy_day', 'lower', 'pain', 'lighter_start', 'skip'));
