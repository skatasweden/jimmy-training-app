/**
 * Effort zones — ONE scale, converted per person (spec 2026-11-23 §4.3). A workout says "zone 4"
 * (or the plain word, `hard`); each person sees it as their own heart rate, watts and pace when
 * they have told the system their max heart rate, FTP and threshold pace — and as an RPE range
 * always. Pure.
 *
 *   zone  level      % of max HR   % of FTP   % of threshold speed   RPE
 *   1     very_easy  50–60         40–55      65–78                  1–2
 *   2     easy       60–70         56–75      78–88                  3–4
 *   3     moderate   70–80         76–90      88–95                  5–6
 *   4     hard       80–90         91–105     95–102                 7–8
 *   5     max        90–100        106–130    102–115                9–10
 */
import type { EffectiveAbilities } from './metrics.js'

export const ZONE_LEVELS = ['very_easy', 'easy', 'moderate', 'hard', 'max'] as const
export type ZoneLevel = (typeof ZONE_LEVELS)[number]

export const ZONE_MIN = 1
export const ZONE_MAX = 5

export interface Range {
  min: number
  max: number
}

export interface ZoneSpec {
  zone: number
  level: ZoneLevel
  name: { sv: string; en: string }
  percent_max_hr: Range
  percent_ftp: Range
  /** Percent of the speed at threshold pace (faster than threshold = above 100). */
  percent_threshold_speed: Range
  rpe: Range
}

export const ZONES: readonly ZoneSpec[] = [
  { zone: 1, level: 'very_easy', name: { sv: 'Mycket lätt', en: 'Very easy' }, percent_max_hr: { min: 50, max: 60 }, percent_ftp: { min: 40, max: 55 }, percent_threshold_speed: { min: 65, max: 78 }, rpe: { min: 1, max: 2 } },
  { zone: 2, level: 'easy', name: { sv: 'Lätt', en: 'Easy' }, percent_max_hr: { min: 60, max: 70 }, percent_ftp: { min: 56, max: 75 }, percent_threshold_speed: { min: 78, max: 88 }, rpe: { min: 3, max: 4 } },
  { zone: 3, level: 'moderate', name: { sv: 'Måttligt', en: 'Moderate' }, percent_max_hr: { min: 70, max: 80 }, percent_ftp: { min: 76, max: 90 }, percent_threshold_speed: { min: 88, max: 95 }, rpe: { min: 5, max: 6 } },
  { zone: 4, level: 'hard', name: { sv: 'Hårt', en: 'Hard' }, percent_max_hr: { min: 80, max: 90 }, percent_ftp: { min: 91, max: 105 }, percent_threshold_speed: { min: 95, max: 102 }, rpe: { min: 7, max: 8 } },
  { zone: 5, level: 'max', name: { sv: 'Max', en: 'Max' }, percent_max_hr: { min: 90, max: 100 }, percent_ftp: { min: 106, max: 130 }, percent_threshold_speed: { min: 102, max: 115 }, rpe: { min: 9, max: 10 } },
]

export function isZone(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= ZONE_MIN && v <= ZONE_MAX
}

/** `easy` → 2. null for anything that is not a level word. */
export function zoneOfLevel(level: unknown): number | null {
  const i = typeof level === 'string' ? (ZONE_LEVELS as readonly string[]).indexOf(level) : -1
  return i < 0 ? null : i + 1
}

/** 2 → `easy`. null outside 1–5. */
export function levelOfZone(zone: unknown): ZoneLevel | null {
  return isZone(zone) ? ZONE_LEVELS[zone - 1] : null
}

/** The measures a person may set by hand per zone (Erik 2026-12-17, own zones). */
export const ZONE_MEASURES = ['bpm', 'watts', 'pace_s_per_km'] as const
export type ZoneMeasure = (typeof ZONE_MEASURES)[number]

/** Bounds of an own range — the same human limits as the abilities they replace. */
export const ZONE_MEASURE_BOUNDS: Record<ZoneMeasure, Range> = {
  bpm: { min: 30, max: 250 },
  watts: { min: 1, max: 2000 },
  pace_s_per_km: { min: 60, max: 1200 },
}

/** Own ranges by zone ('1'–'5') and measure; a missing one = the worked-out range. */
export type OwnZones = Partial<Record<string, Partial<Record<ZoneMeasure, Range>>>>

export interface ZoneTargets {
  bpm: Range | null
  watts: Range | null
  /** Seconds per km; `min` is the FASTEST end (the smaller number). */
  pace_s_per_km: Range | null
  rpe: Range
}

type ZoneAbilities = Pick<EffectiveAbilities, 'max_hr_bpm' | 'ftp_w' | 'threshold_pace_s_per_km' | 'own_zones'>

const pct = (base: number, percent: number) => Math.round((base * percent) / 100)

/**
 * One zone in the person's own units. Each target is null when the ability it needs is missing;
 * RPE is always there. Pace: a share f of threshold SPEED is the pace threshold / f, so the fast
 * end of the zone is the smaller number. An own range (`own_zones`) replaces the worked-out one
 * for its measure. null for a zone outside 1–5.
 */
export function resolveZone(zone: number, abilities: ZoneAbilities = {}): ZoneTargets | null {
  const spec = isZone(zone) ? ZONES[zone - 1] : null
  if (!spec) return null
  const { max_hr_bpm: hr, ftp_w: ftp, threshold_pace_s_per_km: pace } = abilities
  const own = abilities.own_zones?.[String(zone)] ?? {}
  return {
    ...worked(spec, hr, ftp, pace),
    ...(own.bpm ? { bpm: { ...own.bpm } } : {}),
    ...(own.watts ? { watts: { ...own.watts } } : {}),
    ...(own.pace_s_per_km ? { pace_s_per_km: { ...own.pace_s_per_km } } : {}),
  }
}

/** The range worked out from the abilities (null without the ability it needs). */
function worked(spec: ZoneSpec, hr: number | undefined, ftp: number | undefined, pace: number | undefined): ZoneTargets {
  return {
    bpm: typeof hr === 'number' ? { min: pct(hr, spec.percent_max_hr.min), max: pct(hr, spec.percent_max_hr.max) } : null,
    watts: typeof ftp === 'number' ? { min: pct(ftp, spec.percent_ftp.min), max: pct(ftp, spec.percent_ftp.max) } : null,
    pace_s_per_km: typeof pace === 'number'
      ? { min: Math.round(pace / (spec.percent_threshold_speed.max / 100)), max: Math.round(pace / (spec.percent_threshold_speed.min / 100)) }
      : null,
    rpe: { ...spec.rpe },
  }
}

export interface ZoneRow extends ZoneTargets {
  zone: number
  level: ZoneLevel
  /** Which ranges are the person's own (set by hand) rather than worked out. */
  own: Record<ZoneMeasure, boolean>
}

/** The person's whole zone table (the abilities page, GET /abilities). */
export function zoneTable(abilities: ZoneAbilities = {}): ZoneRow[] {
  return ZONES.map((z) => {
    const own = abilities.own_zones?.[String(z.zone)] ?? {}
    return {
      zone: z.zone, level: z.level, ...(resolveZone(z.zone, abilities) as ZoneTargets),
      own: { bpm: !!own.bpm, watts: !!own.watts, pace_s_per_km: !!own.pace_s_per_km },
    }
  })
}
