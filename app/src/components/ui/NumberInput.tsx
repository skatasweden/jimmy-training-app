import type { InputHTMLAttributes } from 'react'
import { Input } from './Input'

interface NumberInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'inputMode'> {
  invalid?: boolean
  /** `decimal` (kilos, RPE) or `numeric` (reps, seconds). Text input + inputMode: no spinner, comma accepted, never zooms (16px). */
  mode?: 'decimal' | 'numeric'
  /** Fixed width for short numbers (`w-[88px]`, `w-[110px]`) — the input itself stays `w-full` of this box. */
  widthClass?: string
}

/** The `Input` recipe for numbers: `type="text"` + `inputMode` so iOS shows the right keypad and the browser adds no spinner; values are strings the caller parses. Right-aligned tabular digits. */
export function NumberInput({ mode = 'numeric', widthClass, className = '', ...props }: NumberInputProps) {
  const input = <Input type="text" inputMode={mode} autoComplete="off" className={`tabular-nums text-right ${className}`} {...props} />
  return widthClass ? <div className={widthClass}>{input}</div> : input
}
