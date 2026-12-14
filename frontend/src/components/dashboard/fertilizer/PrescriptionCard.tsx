import { valueOrDash } from '../../../lib/fertilizer-calculations'

export default function PrescriptionCard({ title, subtitle, rows, columns = 3 }: {
  title: string
  subtitle: string
  rows: { label: string; value?: string }[]
  columns?: 2 | 3 | 4
}) {
  const gridClass = columns === 4 ? 'grid-cols-2 md:grid-cols-4' : columns === 2 ? 'grid-cols-2' : 'grid-cols-[repeat(3,minmax(0,1fr))]'
  return (
    <div className="bg-[var(--orfa-surface-soft)] rounded-[var(--orfa-radius-panel)] p-5">
      <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)] mb-0.5">{title}</p>
      <p className="text-[1.0625rem] text-[var(--orfa-faint)] mb-4">{subtitle}</p>
      <div className={`grid ${gridClass} gap-3`}>
        {rows.map((row) => (
          <div key={row.label} className="bg-white rounded-[var(--orfa-radius-panel)] p-3 text-center">
            <div className="text-[1.0625rem] text-[var(--orfa-faint)]">{row.label}</div>
            <div className="text-[1.375rem] font-semibold text-[var(--orfa-ink)] mt-1">{valueOrDash(row.value)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
