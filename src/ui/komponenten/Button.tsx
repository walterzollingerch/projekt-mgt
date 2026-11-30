'use client'
import { cn } from '../../hilfen'
import { ButtonHTMLAttributes, forwardRef } from 'react'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, children, disabled, ...props }, ref) => {
    const base = 'inline-flex items-center justify-center gap-2 font-medium rounded-md transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed'

    const variants = {
      primary: 'bg-[var(--pm-akzent,#1a5276)] text-white hover:bg-[var(--pm-akzent-dunkel,#154360)] focus:ring-[var(--pm-akzent,#1a5276)]',
      secondary: 'bg-[var(--pm-zweit,#1e8449)] text-white hover:bg-[var(--pm-zweit-dunkel,#186a3b)] focus:ring-[var(--pm-zweit,#1e8449)]',
      danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500',
      ghost: 'text-[var(--pm-akzent,#1a5276)] hover:bg-[var(--pm-akzent-hell,#eaf2f8)] focus:ring-[var(--pm-akzent,#1a5276)]',
      outline: 'border border-[var(--pm-akzent,#1a5276)] text-[var(--pm-akzent,#1a5276)] hover:bg-[var(--pm-akzent-hell,#eaf2f8)] focus:ring-[var(--pm-akzent,#1a5276)]',
    }

    const sizes = {
      sm: 'px-3 py-1.5 text-sm',
      md: 'px-4 py-2 text-sm',
      lg: 'px-6 py-3 text-base',
    }

    return (
      <button
        ref={ref}
        className={cn(base, variants[variant], sizes[size], className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        )}
        {children}
      </button>
    )
  }
)

Button.displayName = 'Button'
export default Button
