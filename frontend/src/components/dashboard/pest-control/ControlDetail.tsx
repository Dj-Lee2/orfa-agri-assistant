import type { ReactNode } from 'react'
import { EITHER_USE, bookTitle, eitherItems, permittedItems, sourceHref, statusSentence, type ControlData, type ControlMeasure, type ControlPair } from '../../../lib/pest-control'
import { StatusBadge } from '../../system'
import { ControlDiagram } from './ControlDiagram'

// 작물·병해충 한 짝의 상세 — 연결 그림 + 수단 목록(허용물질 항목·문헌에 적힌 사용 조건 한 예·출처). 넓은 화면은 셋째 칸, 좁은 화면은 창 안에 그린다.

function MeasureList({ measures, permitted, label }: { measures: ControlMeasure[]; permitted: ControlData['permitted']; label: string }) {
  return (
    <ul aria-label={label} className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {measures.map((measure) => {
        const items = permittedItems(measure, permitted)
        const either = eitherItems(measure, permitted)
        return (
          <li key={`${measure.crop ?? ''}-${measure.m}`} className="px-4 py-3.5">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 break-words font-semibold text-foreground">{measure.m}</span>
              {measure.crop ? <span className="text-label text-muted-foreground">{measure.crop}</span> : null}
              {items.map((item) => (
                <StatusBadge key={item.no} tone="info" className="h-auto min-h-6 max-w-full whitespace-normal py-0.5">허용물질 {item.no}번 {item.name}</StatusBadge>
              ))}
              {either.length ? (
                <StatusBadge tone="info" className="h-auto min-h-6 max-w-full whitespace-normal py-0.5">허용물질 {either.map((item) => `${item.no}번`).join(' 또는 ')}</StatusBadge>
              ) : null}
            </p>
            {either.map((item) => (
              <p key={item.no} className="mt-1 break-words text-label text-muted-foreground">
                {EITHER_USE[item.no] ?? '쓰임에 따라'} {item.no}번 {item.name}{item.condition ? ` · ${item.condition}` : ''}
              </p>
            ))}
            {items.filter((item) => item.condition).map((item) => (
              <p key={item.no} className="mt-1 break-words text-label text-muted-foreground">{items.length > 1 ? `${item.no}번 조건` : '허용 조건'} · {item.condition}</p>
            ))}
            {measure.u ? <p className="mt-1 break-words text-label text-muted-foreground">문헌 예 · {measure.u}</p> : null}
            <p className="mt-1 flex flex-wrap items-center gap-x-3 text-label text-muted-foreground">
              {measure.b ? <span className="tabular-nums">문헌 {measure.b}권</span> : null}
              {measure.s.map((source) => (
                <a
                  key={`${source[0]}-${source[1]}`}
                  href={sourceHref(source)}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-primary underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                >
                  {bookTitle(source[0])} {source[1]}쪽
                </a>
              ))}
            </p>
          </li>
        )
      })}
    </ul>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="mb-2 text-subheading text-foreground">{title}</h3>
      {children}
    </section>
  )
}

export function ControlDetail({ pair, data }: { pair: ControlPair; data: ControlData }) {
  const elsewhere = pair.el ? data.elsewhere[pair.pest] ?? [] : []
  return (
    <>
      <p className="text-body text-foreground">{statusSentence(pair)}</p>
      {pair.ms.length ? (
        <>
          <ControlDiagram crop={pair.crop} pest={pair.pest} measures={pair.ms} permitted={data.permitted} />
          <Block title="방제 수단">
            <MeasureList measures={pair.ms} permitted={data.permitted} label={`${pair.crop} ${pair.pest} 방제 수단`} />
          </Block>
        </>
      ) : null}
      {elsewhere.length ? (
        <Block title="다른 작물의 같은 병해충 수단">
          <MeasureList measures={elsewhere} permitted={data.permitted} label={`다른 작물의 ${pair.pest} 방제 수단`} />
        </Block>
      ) : null}
    </>
  )
}
