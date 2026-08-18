import type { HTMLAttributes, LiHTMLAttributes } from 'react'

/** Data list — the start page's "program log": hairline above, one hairline under each row. Never a box. */
export function Rows({ className = '', ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={`border-t border-line list-none p-0 m-0 ${className}`} {...props} />
}

export function Row({ className = '', ...props }: LiHTMLAttributes<HTMLLIElement>) {
  return <li className={`border-b border-line py-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-8 ${className}`} {...props} />
}
