// 0.8초 넘게 걸릴 때만 보인다(.orfa-late-reveal) — 짧은 로딩마다 회전 표시가 번쩍이지 않게.
// label 은 화면에 보이지 않고 화면 읽기 프로그램에만 읽힌다(회전 표시만으로는 아무것도 읽히지 않는다).
export default function LoadingSpinner({ label = '불러오는 중' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-8">
      <div aria-hidden="true" className="w-6 h-6 border-2 border-[var(--orfa-line)] border-t-[var(--orfa-brand)] rounded-[var(--orfa-radius-control)] orfa-late-reveal" />
      <span className="sr-only">{label}</span>
    </div>
  )
}
