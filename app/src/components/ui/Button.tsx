import { type ButtonHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'accent'
  size?: 'default' | 'athlete'
  loading?: boolean
}

export function Button({
  variant = 'primary',
  size = 'default',
  loading,
  className = '',
  children,
  disabled,
  ...props
}: ButtonProps) {
  const { t } = useTranslation('common')
  const base =
    'font-body font-semibold rounded-pill transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]'
  const sizes: Record<string, string> = {
    default: 'text-sm px-6 py-2',
    athlete: 'text-[16px] min-h-[52px] px-6 w-full active:scale-[0.99]',
  }
  const variants: Record<string, string> = {
    primary: 'bg-brown text-white hover:bg-brown/90',
    outline: 'bg-white text-brown border border-brown hover:bg-brown/5',
    accent:
      'bg-accent text-white font-bold hover:bg-accent-dark hover:-translate-y-0.5 disabled:hover:translate-y-0',
  }
  return (
    <button
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? t('common:loading') : children}
    </button>
  )
}
