/**
 * Onboarding — the conversation an AI should have with a new person (spec 2026-11-23 §4.6,
 * `GET /api/v1/onboarding`). Pure: built from the SAME constants the engines enforce
 * (METRIC_SPECS, the formulas, the learning window) and from what the person has already set
 * (their AbilitiesDto), so the questions can never ask for something the API would refuse and
 * never ask again for something that is already there.
 *
 * Nothing here is stored. An answer is saved with the ability routes (`save` on each question);
 * the first question (what, how often, with what) has no place in the system at all — it is for
 * the AI's own planning.
 */
import { ONE_RM_FORMULAS, ONE_RM_REPS_MAX, SYSTEM_FORMULA } from './formulas.js'
import { LEARN_WINDOW_DAYS } from './learn.js'
import { METRIC_SPECS, type PersonMetric } from './metrics.js'
import type { AbilitiesDto } from './read.js'

export interface OnboardingSave {
  method: 'PUT'
  /** Relative to the API base (/api/v1). `{exercise_id}` is an id from GET /exercises. */
  path: string
  body_example: Record<string, unknown>
}

export interface OnboardingQuestion {
  id: string
  /** The question in the person's language — the AI may rephrase, never add a second question. */
  ask: { sv: string; en: string }
  /** What the answer is used for — say it to the person. */
  why: string
  /** When the question is worth asking; null = always. */
  applies_if: string | null
  /** The system already has an answer (see `current`). */
  answered: boolean
  current: unknown | null
  /** How to save the answer; null = not stored. */
  save: OnboardingSave | null
  tips: string[]
}

export interface OnboardingDto {
  /** At least one ability is entered — the person has been through this before. */
  complete: boolean
  intro: string
  questions: OnboardingQuestion[]
  /** What to do after the questions. */
  then: string[]
}

const INTRO =
  'Ask ONE question at a time, in the person\'s own language (each question is given in Swedish and English). ' +
  'Skip a question that does not apply (applies_if) and one the person does not know the answer to — every ability is optional and a workout works without it. ' +
  'Never guess a number without saying that it is a guess. Save each answer as soon as you have it (save; paths are relative to the API base) and tell the person what it is used for (why). ' +
  'A question with answered: true already has a value (current): confirm it instead of asking again.'

function range(metric: PersonMetric | 'one_rm_kg'): string {
  const s = METRIC_SPECS[metric]
  return `Valid: ${s.min}–${s.max} ${s.unit}.`
}

function metricQuestion(
  abilities: AbilitiesDto,
  metric: PersonMetric,
  q: { id: string; ask: { sv: string; en: string }; why: string; applies_if: string | null; example: number; tips: string[] },
): OnboardingQuestion {
  const current = abilities.metrics[metric]
  return {
    id: q.id,
    ask: q.ask,
    why: q.why,
    applies_if: q.applies_if,
    answered: current !== null,
    current,
    save: { method: 'PUT', path: `/abilities/metrics/${metric}`, body_example: { value: q.example } },
    tips: [...q.tips, range(metric)],
  }
}

export function buildOnboarding(abilities: AbilitiesDto): OnboardingDto {
  const lifts = abilities.exercises.map((e) => ({
    exercise: e.exercise,
    one_rm_kg: e.effective_one_rm_kg,
    source: e.entered ? ('entered' as const) : ('estimated' as const),
  }))
  const enteredLifts = abilities.exercises.some((e) => e.entered !== null)
  const anyMetric = Object.values(abilities.metrics).some((m) => m !== null)

  const questions: OnboardingQuestion[] = [
    {
      id: 'training',
      ask: {
        sv: 'Vad tränar du, hur ofta, och vilken utrustning har du tillgång till?',
        en: 'What do you train, how often, and what equipment do you have?',
      },
      why: 'Decides which of the questions below apply and what kind of program fits. Not stored — keep it in the conversation.',
      applies_if: null,
      answered: false,
      current: null,
      save: null,
      tips: [
        'The API has no field for this answer; use it for your own planning.',
        'Use it to skip questions: no strength training → skip the lifts; no bike with a power meter → skip FTP; no running → skip the threshold pace.',
      ],
    },
    metricQuestion(abilities, 'body_weight_kg', {
      id: 'body_weight',
      ask: { sv: 'Vad väger du ungefär?', en: 'Roughly what do you weigh?' },
      why: 'Kept and shown on the abilities page (watts per kilo). Optional.',
      applies_if: null,
      example: 78.5,
      tips: ['A round number is fine.'],
    }),
    {
      id: 'strength',
      ask: {
        sv: 'Vilka är dina viktigaste styrkeövningar – och vad var ditt tyngsta set nyligen i var och en (vikt × repetitioner)? Eller vet du ditt max?',
        en: 'Which are your main lifts — and for each one, what was a recent heavy set (weight × reps)? Or do you know your max?',
      },
      why: 'Turns a percent_rm load ("80 % of 1RM") into the person\'s own kilos, per exercise.',
      applies_if: 'The person lifts weights.',
      answered: enteredLifts,
      current: lifts.length > 0 ? lifts : null,
      save: { method: 'PUT', path: '/abilities/exercises/{exercise_id}', body_example: { from_set: { weight_kg: 100, reps: 5 } } },
      tips: [
        'One lift at a time. Find the exercise id first: GET /exercises?q=<name> (POST /exercises when it is missing).',
        `A heavy set of 1–${ONE_RM_REPS_MAX} reps is enough: send { "from_set": { "weight_kg", "reps" } } and the server works out the max (formula ∈ ${ONE_RM_FORMULAS.join('|')}, default ${SYSTEM_FORMULA}). A known max is { "one_rm_kg": 120 }.`,
        'Never ask the person to test a real one-rep max for this.',
        `A lift the person has logged in the app in the last ${LEARN_WINDOW_DAYS} days already has an estimate (current, source "estimated"). It is NOT in use: a percentage of it has no kilos until the person has approved a max. Say the number and ask if it sounds right instead of asking for a set, and when they agree save it: { "one_rm_kg": <the number> }.`,
        range('one_rm_kg'),
      ],
    },
    metricQuestion(abilities, 'max_hr_bpm', {
      id: 'max_hr',
      ask: { sv: 'Vet du din maxpuls?', en: 'Do you know your maximum heart rate?' },
      why: 'Turns effort zones and percent_max_hr loads into the person\'s own heart rate.',
      applies_if: 'The person does conditioning or intervals and has a heart-rate monitor or watch.',
      example: 188,
      tips: [
        'The highest number seen in a recent all-out effort (a race, hard uphill intervals) is the best source.',
        'Only as a stated rough start: 220 − age. Tell the person it is an estimate and save it with note "estimated from age".',
      ],
    }),
    metricQuestion(abilities, 'ftp_w', {
      id: 'ftp',
      ask: { sv: 'Vet du din FTP (tröskeleffekt i watt)?', en: 'Do you know your FTP (functional threshold power, in watts)?' },
      why: 'Turns effort zones and percent_ftp loads into the person\'s own watts.',
      applies_if: 'The person rides a bike or a trainer with a power meter.',
      example: 250,
      tips: [
        'FTP is the power they can hold for about an hour; 95 % of the average of a 20-minute all-out test is the usual way to get it.',
        'No power meter → skip. Zones then show heart rate, pace and effort instead.',
      ],
    }),
    metricQuestion(abilities, 'threshold_pace_s_per_km', {
      id: 'threshold_pace',
      ask: { sv: 'Vilket tempo kan du hålla i ungefär en timme när du springer?', en: 'What running pace can you hold for about an hour?' },
      why: 'Turns effort zones into the person\'s own running pace.',
      applies_if: 'The person runs.',
      example: 270,
      tips: [
        'A recent 10 km race pace is close.',
        'Send seconds per kilometre: 4:30 /km = 270.',
      ],
    }),
    metricQuestion(abilities, 'vo2max', {
      id: 'vo2max',
      ask: { sv: 'Visar din klocka ett VO2max-värde?', en: 'Does your watch show a VO2max value?' },
      why: 'Kept and shown; nothing is converted from it in this version.',
      applies_if: 'A watch or a lab test has given the person a number.',
      example: 52,
      tips: ['Skip it when the person does not know.'],
    }),
  ]

  return {
    complete: anyMetric || enteredLifts,
    intro: INTRO,
    questions,
    then: [
      'Read GET /abilities: `zones` is the person\'s own zone table (zone 1–5 = very_easy … max, with their heart rate, watts and pace) and `exercises[].in_use_one_rm_kg` is the max in use per lift (null = the person has not approved one yet, and percent_rm sets in that lift have no kilos).',
      'Build or follow a program whose loads are RELATIVE — percent_rm, zone (or level), percent_ftp, percent_max_hr — so the same program fits this person and everybody else who follows it.',
      'After each POST /workouts and PUT /workouts/{id}/rows, read coach.warnings (it should be []) and coach.steps[].guide — each set in this person\'s own numbers.',
      'Look at GET /abilities again now and then: a `suggestion` on an exercise means the logs say the person is stronger than the entered max (reason logged_more), or that they have no max in use yet (no_max_yet). Tell them, and if they agree PUT the suggested value.',
    ],
  }
}
