/**
 * A single choice as 44px pills that wrap (DESIGN_SYSTEM "Long single choice"): the chosen one ink,
 * the others soft paper. For options whose words do not fit equal segments at 320 px, and for a
 * filter that should read as soft buttons (the requirement profile's Alla · Svagheter · Styrkor).
 */
export function Pills<T extends string>({ label, options, value, onChange, render }: { label: string; options: readonly T[]; value: T | null; onChange: (v: T) => void; render: (v: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={`min-h-[44px] rounded-full px-4 text-[0.95rem] font-medium [touch-action:manipulation] active:scale-[0.97] ${value === o ? 'bg-ink text-paper' : 'bg-paper-2 text-ink'}`}>
          {render(o)}
        </button>
      ))}
    </div>
  )
}
