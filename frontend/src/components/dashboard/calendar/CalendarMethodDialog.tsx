import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
// [계산 근거 열기] 다이얼로그.
// 2026-08-17 오너 지시로 원리만 남기고 간결화 — 파라미터 출처·기준온도·GDD 계산법·
// 적산온도 목표값·출처 문자열 같은 세부 수치는 걷어냈다(PROVENANCE·API meta에는 유지).
// 남긴 3줄은 전부 정직성 축이라 빼지 말 것: ①적산온도 원리 ②○ 항목은 계산 밖
// ③평년이지 올해 날씨 아님 + 미반영 변수.
// (1℃당 3~9일 이동 줄은 2026-08-17 오너 지시로 제거 — 원리가 아니라 민감도라서.)

export default function CalendarMethodDialog({ periodText = '평년', thisYear = false }: { periodText?: string; thisYear?: boolean }) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <button
            type="button"
            className="inline-flex min-h-10 items-center font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        계산 방법 ›
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[1.25rem] font-semibold text-[var(--orfa-ink)]">
            이 일정은 이렇게 계산됐습니다
          </DialogTitle>
          <DialogDescription className="sr-only">
            작기 캘린더 계산에 쓰인 파라미터와 기온 자료, 계산에 쓰지 않는 항목 목록
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2.5 text-[1.0625rem] leading-relaxed text-[var(--orfa-text)]">
          <li>
            · ● 표시 항목은 심는 날부터 하루하루 기온을 쌓아, 작물마다 정해진 양에 닿는 날로 잡습니다. 하루치는
            일 최고·최저기온을 사인 곡선으로 보고 기준온도 위 면적으로 셉니다(단일 사인법).
          </li>
          <li>
            · 벼는 적산온도가 아니라 품종별 한계일장과 온도 반응을 곱해 쌓은 값이 화아분화 값에 닿은 날 + 32일을
            출수로, 출수 뒤 일평균기온 누적 1,100~1,200℃를 수확으로 잡습니다(국립식량과학원 2019 인공기상실 시험 모수).
          </li>
          <li>
            · ○ 표시 항목은 이 계산과 무관합니다. 심는 날에서 며칠을 더하거나 뺀 값이라 지역·기후가
            달라져도 바뀌지 않습니다.
          </li>
          <li>
            {thisYear
              ? `· 쓰는 기상 자료는 심는 날부터 어제까지의 기상청 관측소 실측, 오늘부터 열흘의 예보, 그 뒤는 ${periodText} 평년 기온(일 최고·최저)입니다.`
              : `· 쓰는 기상 자료는 ${periodText} 평년 기온(일 최고·최저)뿐입니다. 올해 날씨도, 예보도 아닙니다.`}
            강수·토양·품종 차이와 수량·병해충은 들어가지 않습니다.
          </li>
        </ul>
      </DialogContent>
    </Dialog>
  )
}
