/**
 * The coach's voice: short beeps and a buzz at the turns of a clock. Sound needs a tap first
 * (browsers refuse audio before one), so `primeCues()` is called from the buttons that start a
 * clock. Everything here fails silently — a phone that cannot beep still shows the clock.
 */
const SOUND_KEY = 'fs.coach.sound'

type AudioCtor = typeof AudioContext
let ctx: AudioContext | null = null

export function soundOn(): boolean {
  try { return localStorage.getItem(SOUND_KEY) !== 'off' } catch { return true }
}

export function setSoundOn(on: boolean): void {
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off') } catch { /* private mode */ }
}

/** Call inside a tap: creates (or wakes) the audio context so later beeps are allowed. */
export function primeCues(): void {
  try {
    const Ctor: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext
    if (!Ctor) return
    ctx ??= new Ctor()
    if (ctx.state === 'suspended') void ctx.resume()
  } catch { /* no audio */ }
}

function tone(frequency: number, seconds: number, at = 0): void {
  if (!ctx || !soundOn()) return
  try {
    const start = ctx.currentTime + at
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds)
    osc.connect(gain).connect(ctx.destination)
    osc.start(start)
    osc.stop(start + seconds + 0.05)
  } catch { /* no audio */ }
}

function buzz(pattern: number | number[]): void {
  try { navigator.vibrate?.(pattern) } catch { /* no vibration */ }
}

/** One of the last three seconds. */
export function cueTick(): void {
  tone(660, 0.12)
}

/** Work starts: one long high note. */
export function cueGo(): void {
  tone(990, 0.5)
  buzz([120, 60, 120])
}

/** Work is over (rest starts, or the set is done): two falling notes. */
export function cueRest(): void {
  tone(660, 0.18)
  tone(495, 0.32, 0.2)
  buzz(250)
}
