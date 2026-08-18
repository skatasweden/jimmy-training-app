import { type ButtonHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` = the green `.btn--primary` (turns ink on hover) · `ghost` = hairline outline · `light` = paper on a dark ground · `danger` = hairline in the one error colour. */
  variant?: 'primary' | 'ghost' | 'light' | 'danger'
  size?: 'default' | 'athlete'
  loading?: boolean
}

/** The start page's `.btn`, verbatim: 3px radius, 0.9rem/500, 250ms colour transitions. */
export const buttonClass = ({ variant = 'primary', size = 'default' }: Pick<ButtonProps, 'variant' | 'size'> = {}) => {
  const base =
    'inline-flex items-center justify-center gap-[0.5em] font-body font-medium tracking-[0.01em] rounded border transition-[background-color,color,border-color,transform] duration-[250ms] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed [touch-action:manipulation]'
  const sizes: Record<string, string> = {
    default: 'text-[0.9rem] px-[1.5em] py-[0.85em]',
    athlete: 'text-[16px] min-h-[52px] w-full px-[1.5em] active:scale-[0.99]',
  }
  const variants: Record<string, string> = {
    primary: 'bg-accent text-paper border-transparent hover:bg-ink disabled:hover:bg-accent',
    ghost: 'bg-transparent text-ink border-line hover:border-ink',
    light: 'bg-paper text-ink border-transparent hover:bg-transparent hover:text-paper hover:border-line-on-dark',
    danger: 'bg-transparent text-danger border-danger/40 hover:border-danger',
  }
  return `${base} ${sizes[size]} ${variants[variant]}`
}

export function Button({ variant = 'primary', size = 'default', loading, className = '', children, disabled, ...props }: ButtonProps) {
  const { t } = useTranslation('common')
  return (
    <button className={`${buttonClass({ variant, size })} ${className}`} disabled={disabled || loading} {...props}>
      {loading ? t('common:loading') : children}
    </button>
  )
}
