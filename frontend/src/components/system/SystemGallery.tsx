import { useState } from 'react'
import { MessageCircle } from 'lucide-react'
import {
  Action, ActionLink, Callout, Card, CardTitle, ChartFrame, Disclosure, EmptyState, ErrorState, LoadingState,
  PageHeader, Section, SegmentedControl, SourceNote, Stat, StatGroup, StatusBadge, TONE_LABEL, type Tone,
} from './index'

const TONES: Tone[] = ['neutral', 'info', 'caution', 'danger']

/** ORFA UI 부품 견본 — 개발용 화면(/__ui). 새 부품·변형은 여기에 먼저 놓고 본다. */
export default function SystemGallery() {
  const [view, setView] = useState<'a' | 'b' | 'c'>('a')
  return (
    <div className="h-full overflow-y-auto">
      <div className="orfa-ui">
        <PageHeader
          title="ORFA UI 부품"
          description="모든 기능 화면이 같은 글자 단계·간격·상태 색을 쓰도록 만든 공용 부품입니다."
          actions={<><Action>보조</Action><Action variant="primary">주 행동</Action></>}
        />

        <Section title="글자 단계" description="text-display · title · heading · subheading · body · label">
          <Card className="space-y-2">
            <p className="text-display text-foreground">23°</p>
            <p className="text-title text-foreground">화면 제목·대표 값 30</p>
            <p className="text-heading text-foreground">구역 제목 20</p>
            <p className="text-subheading text-foreground">카드 제목·값 18 굵게</p>
            <p className="text-body text-subtle">본문 17 — 진함(제목·값) / 보통(본문) / 흐림(이름표) 세 가지 글자 색만 씁니다.</p>
            <p className="text-label text-muted-foreground">이름표·보조 15</p>
          </Card>
        </Section>

        <Section title="상태 네 단계" description="노랑·빨강은 행동을 바꿔야 할 때만">
          <Card>
            <div className="flex flex-wrap gap-2">
              {TONES.map((tone) => <StatusBadge key={tone} tone={tone}>{TONE_LABEL[tone]}</StatusBadge>)}
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {TONES.map((tone) => (
                <Card key={tone} as="div" tone={tone} variant="muted" className="py-3">
                  <p className="text-subheading text-foreground">왼쪽 띠: {TONE_LABEL[tone]}</p>
                </Card>
              ))}
            </div>
          </Card>
        </Section>

        <Section title="숫자 칸" description="테두리 없이 선으로 나눈 한 줄">
          <Card>
            <CardTitle aside={<StatusBadge tone="info">확인</StatusBadge>}>카드 제목</CardTitle>
            <StatGroup>
              <Stat label="강수" value="0" unit="mm" />
              <Stat label="바람" value="서북서 1.4" unit="m/s" />
              <Stat label="습도" value="32" unit="%" />
              <Stat label="ORFA 점수" value="38.9" hint="개선 필요" />
            </StatGroup>
          </Card>
        </Section>

        <Section title="단추와 보기 전환">
          <Card className="flex flex-wrap items-center gap-3">
            <Action variant="primary">주 행동</Action>
            <Action>보조</Action>
            <Action variant="ghost"><MessageCircle aria-hidden="true" />글자형</Action>
            <Action variant="primary" size="lg">큰 주 행동 44</Action>
            <ActionLink href="https://www.weather.go.kr">바깥 링크</ActionLink>
            <SegmentedControl label="보기" value={view} onChange={setView} options={[{ value: 'a', label: '달별' }, { value: 'b', label: '누적' }, { value: 'c', label: '표' }]} />
          </Card>
        </Section>

        <Section title="안내·상태 상자">
          <div className="grid gap-3">
            <Callout tone="info" title="알아 두면 좋은 것">본문은 한두 문장으로.</Callout>
            <Callout tone="caution" title="행동을 바꿔야 하는 것" action={<Action>확인</Action>}>강풍 예보 — 오후 방제는 미루세요.</Callout>
            <EmptyState title="이 지역에 등록된 자료가 없습니다">이웃 리·동을 검색해 보세요.</EmptyState>
            <ErrorState title="불러오지 못했습니다" action={<Action variant="primary">다시 불러오기</Action>}>잠시 뒤 다시 시도해 주세요.</ErrorState>
            <LoadingState label="불러오는 중" />
          </div>
        </Section>

        <Section title="접기와 그래프 틀">
          <Disclosure summary="자세히 보기">펼친 내용</Disclosure>
          <Card className="mt-3">
            <ChartFrame legend={[{ label: '기온', color: 'var(--orfa-price-up)' }, { label: '강수량', color: 'var(--chart-5)', shape: 'bar' }]} note="향후 6시간 강수 없음">
              <div className="h-24 rounded-lg bg-muted" />
            </ChartFrame>
          </Card>
        </Section>

        <SourceNote details={<p>판정 기준 설명</p>}>출처 기상청 단기예보 · 10/2 17시 기준</SourceNote>
      </div>
    </div>
  )
}
