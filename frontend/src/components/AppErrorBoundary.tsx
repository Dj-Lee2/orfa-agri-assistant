import { Component, type ErrorInfo, type ReactNode } from 'react'

type AppErrorBoundaryProps = {
  children: ReactNode
}

type AppErrorBoundaryState = {
  hasError: boolean
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ORFA 화면 오류:', error, info.componentStack)
  }

  private retry = () => {
    this.setState({ hasError: false })
    window.location.reload()
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <main className="flex min-h-dvh items-center justify-center bg-white px-4 py-8 text-center">
        <section className="w-full max-w-[420px] rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-white px-5 py-6 shadow-[0_18px_36px_-28px_rgba(25,31,40,0.24)]">
          <p className="text-[1.0625rem] font-semibold text-[var(--orfa-muted)]">화면을 불러오지 못했습니다</p>
          <h1 className="mt-2 text-[1.375rem] font-semibold tracking-normal text-[var(--orfa-ink)]">
            잠시 뒤 다시 시도해 주세요
          </h1>
          <p className="mt-2 text-[1.125rem] leading-relaxed text-[var(--orfa-text-soft)]">
            네트워크가 불안정하거나 화면 일부를 불러오는 중 문제가 생겼습니다. 입력 내용은 가능하면 유지되지만, 계속 보이지 않으면 새로고침해 주세요.
          </p>
          <button
            type="button"
            onClick={this.retry}
            className="mt-5 inline-flex min-h-11 items-center justify-center rounded-[var(--orfa-radius-control)] bg-[var(--orfa-brand)] px-4 text-[1.0625rem] font-medium text-white transition hover:bg-[var(--orfa-brand-deep)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
          >
            다시 시도
          </button>
        </section>
      </main>
    )
  }
}
