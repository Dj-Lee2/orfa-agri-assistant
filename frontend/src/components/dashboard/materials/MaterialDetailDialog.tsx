import { useEffect, useState, type ReactNode } from 'react'
import { fetchMaterialDetail, type MaterialDetail, type OrganicMaterialItem } from '../../../api/dashboard'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fmtDate8, materialValidityText } from '../../../lib/materials-display'
import { ErrorState, LoadingState, SourceNote, StatusBadge } from '../../system'

// 유기농업자재 한 건의 상세 — 국립농산물품질관리원 공시현황 조회(일간 수집)에서 온 주성분·작물별 사용 방법·
// 효능·주의사항·연락처. 목록(카탈로그)에 있는 값은 바로 보이고, 상세는 창을 열 때 불러온다.

type DetailState = { status: 'loading' } | { status: 'ok'; item: MaterialDetail; dataDate: string } | { status: 'missing' } | { status: 'error' }

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-foreground">{children}</dd>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-4">
      <h3 className="mb-2 text-subheading text-foreground">{title}</h3>
      {children}
    </section>
  )
}

// 공시 원문은 O/X로 적힌 칸이 있다.
function yesNo(value: string) {
  const v = value.trim()
  if (!v || v === 'X' || v === '-') return '없음'
  if (v === 'O') return '있음'
  return v
}

function lines(text: string) {
  return text.split('\n').map((line) => line.replace(/^[-○·•]\s*/, '').trim()).filter(Boolean)
}

function UsageTable({ rows }: { rows: MaterialDetail['usage'] }) {
  const hasPests = rows.some((row) => row.pests)
  const hasNote = rows.some((row) => row.note)
  return (
    <>
      {/* 넓은 화면: 표 */}
      <div className="overflow-x-auto rounded-lg border border-border max-sm:hidden">
        <table className="w-full text-left text-label">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">작물</th>
              {hasPests ? <th scope="col" className="px-3 py-2 font-medium">적용 병해충</th> : null}
              <th scope="col" className="px-3 py-2 whitespace-nowrap font-medium">사용 시기</th>
              <th scope="col" className="px-3 py-2 whitespace-nowrap font-medium">사용량</th>
              <th scope="col" className="px-3 py-2 whitespace-nowrap font-medium">처리 방법</th>
              {hasNote ? <th scope="col" className="px-3 py-2 font-medium">비고</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, index) => (
              <tr key={index} className="align-top">
                <td className="px-3 py-2 font-medium text-foreground">{row.crops || '–'}</td>
                {hasPests ? <td className="px-3 py-2">{row.pests || '–'}</td> : null}
                <td className="whitespace-nowrap px-3 py-2">{row.timing || '–'}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{row.amount || '–'}</td>
                <td className="px-3 py-2">{row.method || '–'}</td>
                {hasNote ? <td className="px-3 py-2">{row.note}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* 휴대폰: 줄마다 한 덩어리 */}
      <ul className="divide-y divide-border rounded-lg border border-border sm:hidden">
        {rows.map((row, index) => (
          <li key={index} className="px-3 py-2.5">
            <p className="font-medium text-foreground">{row.crops || '–'}{row.pests ? <span className="font-normal text-muted-foreground"> · {row.pests}</span> : null}</p>
            <p className="mt-0.5 text-label text-muted-foreground">
              {[row.timing, row.amount, row.method, row.note].filter(Boolean).join(' · ')}
            </p>
          </li>
        ))}
      </ul>
    </>
  )
}

export function MaterialDetailDialog({ item, open, onOpenChange }: {
  item: OrganicMaterialItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [state, setState] = useState<DetailState>({ status: 'loading' })
  const key = item?.disclosure_no ?? ''

  useEffect(() => {
    if (!open || !key) return
    let alive = true
    setState({ status: 'loading' })
    fetchMaterialDetail(key)
      .then((data) => {
        if (!alive) return
        if (data.status === 'ok' && data.item) setState({ status: 'ok', item: data.item, dataDate: data.data_date ?? '' })
        else setState({ status: data.status === 'not_found' ? 'missing' : 'error' })
      })
      .catch(() => { if (alive) setState({ status: 'error' }) })
    return () => { alive = false }
  }, [open, key])

  if (!item) return null
  const detail = state.status === 'ok' ? state.item : null
  const kindLabel = detail?.kind_label || item.material_kind_label || item.category
  const materialName = detail?.material_name || item.material_type
  const price = (detail?.price || item.price || '').trim()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-heading">
            {item.brand_name || '(상표명 없음)'}
            {item.withdrawn ? <StatusBadge tone="caution">공시 해제</StatusBadge> : item.is_valid ? null : <StatusBadge tone="neutral">기간 만료</StatusBadge>}
          </DialogTitle>
          <DialogDescription className="text-label">
            {[materialName, kindLabel, item.disclosure_no].filter(Boolean).join(' · ')}
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 max-sm:grid-cols-1">
          <Field label="유효기간">{materialValidityText(item)}</Field>
          <Field label="가격">{price || '공시에 없음'}</Field>
          <Field label="공시사업자">{detail?.producer || item.producer || '–'}</Field>
          <Field label="연락처">
            {detail?.contact
              ? <a className="text-primary underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center" href={`tel:${detail.contact.replace(/[^\d+]/g, '')}`}>{detail.contact}</a>
              : '–'}
          </Field>
          <Field label="공시기관">{detail?.agency || item.agency || '–'}</Field>
          <Field label="등재일">{fmtDate8(detail?.registered_at || item.registered_at)}</Field>
          {detail ? <Field label="효능 표시">{detail.display || '없음'}</Field> : null}
          {detail ? <Field label="농약·비료 등록">{yesNo(detail.registration)}</Field> : null}
        </dl>

        {state.status === 'loading' ? <LoadingState label="공시 상세를 불러오는 중" lines={4} /> : null}
        {state.status === 'error' ? <ErrorState title="상세를 불러오지 못했습니다">잠시 뒤 다시 열어 주세요.</ErrorState> : null}
        {state.status === 'missing' ? (
          <p className="border-t border-border pt-4 text-label text-muted-foreground">
            이 공시는 국립농산물품질관리원 공시현황에서 상세(주성분·사용 방법)를 찾지 못했습니다. 공시가 해제됐거나 아직 실리지 않았을 수 있습니다.
          </p>
        ) : null}

        {detail ? (
          <>
            {detail.ingredients.length ? (
              <Block title="주성분(원료)">
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {detail.ingredients.map((x, index) => (
                    <li key={index} className="flex items-baseline justify-between gap-4 px-3 py-2">
                      <span className="min-w-0 break-words text-foreground">{x.name}</span>
                      {x.percent ? <span className="shrink-0 tabular-nums text-muted-foreground">{x.percent}%</span> : null}
                    </li>
                  ))}
                </ul>
              </Block>
            ) : null}
            {detail.usage.length ? (
              <Block title="사용 방법">
                <UsageTable rows={detail.usage} />
              </Block>
            ) : null}
            {detail.effect_detail ? (
              <Block title="효능·효과">
                <p className="whitespace-pre-line text-foreground">{detail.effect_detail}</p>
              </Block>
            ) : null}
            {detail.precautions ? (
              <Block title="사용·보관 주의사항">
                <ul className="list-disc space-y-1 pl-5 text-foreground marker:text-muted-foreground">
                  {lines(detail.precautions).map((line, index) => <li key={index}>{line}</li>)}
                </ul>
              </Block>
            ) : null}
            {detail.note || detail.factory_address || detail.insurance ? (
              <Block title="그 밖의 공시 내용">
                <dl className="grid gap-y-3">
                  {detail.note ? <Field label="기타사항"><span className="whitespace-pre-line">{detail.note}</span></Field> : null}
                  {detail.factory_address ? <Field label="제조장 주소">{detail.factory_address}</Field> : null}
                  {detail.insurance ? <Field label="책임보험">{yesNo(detail.insurance)}</Field> : null}
                </dl>
              </Block>
            ) : null}
          </>
        ) : null}

        <SourceNote>
          국립농산물품질관리원 유기농업자재 공시현황{state.status === 'ok' && state.dataDate ? ` · ${state.dataDate} 수집` : ''} · 사기 전에 제품 라벨의 공시번호와 유효기간을 확인하세요.
        </SourceNote>
      </DialogContent>
    </Dialog>
  )
}
