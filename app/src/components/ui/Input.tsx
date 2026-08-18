import type { InputHTMLAttributes } from 'react'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean
}

/** Brandbook `.field input`: 16px (never zooms on mobile), 12px radius, focus = denser rule + soft shadow, never a colored outline. */
export function Input({ invalid, className = '', ...props }: InputProps) {
  const base =
    'w-full font-body text-[16px] text-brown bg-white border-[1.5px] rounded-[12px] px-[14px] py-[11px] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-text-muted/55 focus:border-[rgba(26,15,9,.52)] focus:shadow-[0_6px_18px_rgba(30,19,12,.06)] disabled:opacity-50'
  const border = invalid ? 'border-accent' : 'border-border'
  return <input aria-invalid={invalid || undefined} className={`${base} ${border} ${className}`} {...props} />
}
