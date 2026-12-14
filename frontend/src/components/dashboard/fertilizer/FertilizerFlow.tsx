// 비료 처방 — 노드 흐름(토양건강성 실험실 '노드 흐름'과 같은 방식).
// ① 필지 → ② 작물·면적 → ③ 처방 성분량(흙토람) → ④ 퇴비·유기자재 → ⑤ 복합비료 → ⑥ 단일 비료 → ⑦ 준비할 것.
// 노드에서 하나를 바꾸면 뒤 노드가 바로 다시 계산된다(조회 단추 없음). 계산은 lib/fertilizer-flow(예전 화면과 같은 함수).
// 고른 값은 이 기기 브라우저에 기억해 다음에 열면 같은 결과가 바로 나온다.
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ArrowDown, Blend, Check, ClipboardList, Copy, FlaskConical, Leaf, MapPin, Printer, Save, Sprout, TestTubes, Trash2, Wheat } from 'lucide-react'
import type { FertilizerPrescriptionItem } from '@/types/dashboard'
import {
  AREA_UNITS,
  NUTRIENT_LABELS,
  ORGANIC_MATERIAL_PRESETS,
  PRODUCT_FERTILIZER_PRESETS,
  RICE_QUALITY,
  formatFertilizerAmount,
  schedulePeriod,
  defaultPlantingDate,
  schedulePassed,
  type AreaUnit,
} from '@/lib/fertilizer-calculations'
import { BLENDED_FERTILIZER_PRESETS, shownBlendCandidates, type NutrientKind } from '@/lib/fertilizer-blend-planning'
import {
  BLEND_NONE,
  NUTRIENT_SHORT,
  computeFertilizerFlow,
  coverage,
  prepItems,
  prescribedCompostKg,
  readFlowState,
  writeFlowState,
  type FertilizerFlowSettings,
  type FlowState,
} from '@/lib/fertilizer-flow'
import {
  buildFertilizerShareText,
  makeFertilizerShareRecordId,
  readFertilizerShareRecords,
  removeFertilizerShareRecord,
  saveFertilizerShareRecord,
  type FertilizerShareRecord,
} from '@/lib/fertilizer-share'
import { formatSoilExamDate, makeSoilFieldCoreMetrics } from '@/lib/soil-field-display'
import { findLots, isOffRange, parcelKey, soilValueText, type SoilParcel } from '@/lib/soil-parcels'
import type { FarmSoilRegion } from '@/lib/farm-store'
import { Action, DatePicker, Disclosure, SegmentedControl } from '@/components/system'
import { RegionSearch } from '@/components/farm/FarmRail'
import { useFarms, type FarmsApi } from '@/components/farm/use-farms'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { clsx as cn } from 'clsx'
import { FlowEdges, FlowField, FlowNode, FlowNote, FlowValue, FlowWaiting, NutrientTable } from './FlowCanvas'
import { FLOW_INPUT_CLASS } from './flow-classes'
import FertilizerPrintSheet from './FertilizerPrintSheet'
import PrescriptionResultSection from './PrescriptionResultSection'
import { useCropSearch, usePrescription, useSoilParcels, type PrescriptionParams } from './use-fertilizer-flow'
import { isCommitEnter } from '@/lib/ime'
import { scrollOptionIntoList } from '@/lib/listbox-scroll'
import { focusUndoButton, useUndoableRemoval } from '@/lib/use-undoable-removal'
import { isKeyboardActivation } from '@/components/layout/conversation-focus'
import { UndoStatus } from '@/components/common/UndoStatus'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const KINDS: NutrientKind[] = ['n', 'p', 'k']
const kg = (value: number | null | undefined) => (value === null || value === undefined ? '–' : formatFertilizerAmount(value))

function useFlowState() {
  const [state, setState] = useState<FlowState>(readFlowState)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    writeFlowState(state)
  }, [state])
  return [state, setState] as const
}

// ── ① 필지

function ParcelNode({ state, setState, parcels, parcel, farms }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  parcels: ReturnType<typeof useSoilParcels>
  parcel: SoilParcel | null
  farms: FarmsApi
}) {
  const [changing, setChanging] = useState(false)
  const [lotQuery, setLotQuery] = useState('')
  const region = state.region
  const farm = region ? farms.findBySoil(region.code) : null
  const soilFarms = farms.farms.filter((f) => f.soil)
  const found = parcels.status === 'ok' ? findLots(parcels.parcels, lotQuery).list : []
  // 지번으로 걸러도 고른 필지는 목록에 남긴다(고른 값이 사라진 것처럼 보이지 않게)
  const list = parcel && !found.includes(parcel) ? [parcel, ...found] : found
  const pickRegion = (next: FarmSoilRegion) => {
    setChanging(false)
    setLotQuery('')
    setState((s) => ({ ...s, region: { code: next.code, label: next.label }, parcel: null }))
  }
  const metrics = parcel ? makeSoilFieldCoreMetrics(parcel) : []

  return (
    <FlowNode
      step={1}
      title="필지"
      icon={MapPin}
      done={Boolean(parcel?.pnu_code)}
      busy={parcels.status === 'loading'}
      hint={parcels.status === 'ok' ? `검정 필지 ${parcels.parcels.length}곳` : undefined}
      result={parcel ? (
        <>
          <FlowValue>{parcel.lot} <span className="text-body font-normal text-muted-foreground">{parcel.exam_type} · 검정 {formatSoilExamDate(parcel.exam_day)}</span></FlowValue>
          <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="토양검정 값">
            {metrics.map((m) => (
              <li key={m.key} className={cn('inline-flex h-7 items-center gap-1 rounded-md px-2 text-label tabular-nums', isOffRange(m) ? 'bg-caution-soft text-caution' : 'bg-muted text-foreground')}>
                <span className="font-normal">{m.key === 'k' ? '칼륨' : m.label}</span>
                <span className="font-semibold">{soilValueText(parcel[m.key])}{m.unit ? <span className="ml-0.5 font-normal">{m.unit}</span> : null}</span>
                {isOffRange(m) ? <span className="font-normal">{m.statusLabel}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : parcels.status === 'error' ? (
        <div className="grid gap-2">
          <FlowNote className="text-danger">{parcels.message}</FlowNote>
          <Action onClick={parcels.retry} className="justify-self-start">다시 불러오기</Action>
        </div>
      ) : parcels.status === 'empty' ? (
        <FlowWaiting>이 리에는 토양검정 자료가 없습니다. 이웃 리를 찾아 보세요.</FlowWaiting>
      ) : (
        <FlowWaiting>{region ? '처방 받을 필지를 고르세요.' : '농장이 있는 리를 찾으세요.'}</FlowWaiting>
      )}
    >
      {region && !changing ? (
        <div className="flex min-w-0 items-center gap-2">
          {/* 주소는 한 줄 말줄임 그대로, 전체 주소는 마우스를 올리거나 Tab으로 초점을 주면 말풍선으로(merged #78 — title은 키보드·터치로 못 봄).
              화면 읽기 프로그램에는 짧은 주소 대신 전체 주소를 읽힌다. */}
          <Tooltip>
            <TooltipTrigger
              delay={400}
              render={<p tabIndex={0} className="min-w-0 flex-1 truncate rounded-sm text-body font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />}
            >
              {farm ? <span className="mr-1.5 text-muted-foreground">{farm.name} ·</span> : null}
              <span aria-hidden="true">{region.label.split(' ').slice(-2).join(' ')}</span>
              <span className="sr-only">{region.label}</span>
            </TooltipTrigger>
            <TooltipContent side="bottom" aria-hidden="true" className="break-keep">{farm ? `${farm.name} · ` : ''}{region.label}</TooltipContent>
          </Tooltip>
          <Action onClick={() => setChanging(true)} className="h-9">바꾸기</Action>
        </div>
      ) : (
        <div className="grid gap-2">
          <RegionSearch<FarmSoilRegion>
            kind="soil"
            id="fertilizer-region-search"
            autoFocus={changing}
            placeholder="리 이름 (예: 설악면 회곡리)"
            onCancel={region ? () => setChanging(false) : undefined}
            onPick={pickRegion}
          />
          {soilFarms.length ? (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="내 농장">
              <span className="text-label font-normal text-muted-foreground">내 농장</span>
              {soilFarms.slice(0, 4).map((f) => (
                <button key={f.id} type="button" onClick={() => f.soil && pickRegion(f.soil)}
                  className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-label text-foreground hover:bg-muted">
                  <Sprout className="size-3.5 text-success" aria-hidden="true" />{f.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {region && !changing && parcels.status === 'ok' ? (
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
          <input
            type="search"
            value={lotQuery}
            onChange={(e) => setLotQuery(e.target.value)}
            placeholder="지번"
            aria-label="지번으로 필지 찾기"
            className={FLOW_INPUT_CLASS}
          />
          <select
            aria-label="토양검정 필지"
            value={parcel ? parcelKey(parcel) : ''}
            onChange={(e) => setState((s) => ({ ...s, parcel: e.target.value || null }))}
            className={cn(FLOW_INPUT_CLASS, 'cursor-pointer', !parcel && 'text-muted-foreground')}
          >
            <option value="">{list.length ? `필지 (${list.length}곳)` : '맞는 지번 없음'}</option>
            {list.map((p) => (
              <option key={parcelKey(p)} value={parcelKey(p)}>
                {p.lot} · {p.exam_type}{farm?.lots.includes(p.lot) ? ' · 내 필지' : ''} · {p.exam_day.slice(0, 4)}
              </option>
            ))}
          </select>
        </div>
      ) : region && !changing && parcels.status === 'loading' ? (
        <div className="h-11 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true" />
      ) : null}
    </FlowNode>
  )
}

// ── ② 작물·면적

const CROP_LIST_ID = 'fertilizer-crop-list'

function CropNode({ state, setState, flowArea }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  flowArea: { factor: number | null; label: string; multiplier: string }
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  // 콤보 상자 — ↑↓로 고를 칸(-1 = 아직 안 움직임: Enter는 첫 칸). 선택지는 포커스를 받지 않는다(FarmRail RegionSearch와 같은 방식)
  const [activeIndex, setActiveIndex] = useState(-1)
  const listRef = useRef<HTMLUListElement>(null)
  const search = useCropSearch(open ? query : '')
  const crop = state.crop
  const showList = open && Boolean(query.trim()) && !search.searching && search.items.length > 0
  const active = showList ? Math.min(activeIndex, search.items.length - 1) : -1
  const activeOptionId = active >= 0 ? `${CROP_LIST_ID}-${active}` : undefined
  useEffect(() => {
    if (activeOptionId) scrollOptionIntoList(listRef.current, document.getElementById(activeOptionId))
  }, [activeOptionId])
  const setSettings = (patch: Partial<FertilizerFlowSettings>) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }))
  const pick = (code: string, name: string) => {
    setOpen(false)
    setQuery('')
    setActiveIndex(-1)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setState((s) => ({ ...s, crop: { code, name }, riceQuality: '1' }))
  }
  return (
    <FlowNode
      step={2}
      title="작물·면적"
      icon={Wheat}
      done={Boolean(crop) && flowArea.factor !== null}
      result={crop ? (
        <>
          <FlowValue>{crop.name}</FlowValue>
          <FlowNote>{flowArea.factor === null ? '면적을 넣으세요' : `${flowArea.label} · 10a 처방의 ${flowArea.multiplier}`}</FlowNote>
        </>
      ) : <FlowWaiting>작물을 찾아 고르세요.</FlowWaiting>}
    >
      <FlowField label="작물" htmlFor="fertilizer-crop-search">
        <div className="relative">
          <input
            id="fertilizer-crop-search"
            type="search"
            role="combobox"
            aria-expanded={showList}
            aria-controls={CROP_LIST_ID}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            value={open ? query : crop?.name ?? ''}
            onFocus={() => { setOpen(true); setQuery(''); setActiveIndex(-1) }}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onChange={(e) => { setOpen(true); setQuery(e.target.value); setActiveIndex(-1) }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { setOpen(false); (e.target as HTMLInputElement).blur() }
              if (e.key === 'ArrowDown' && showList) { e.preventDefault(); setActiveIndex(Math.min(search.items.length - 1, active + 1)) }
              if (e.key === 'ArrowUp' && showList) { e.preventDefault(); setActiveIndex(Math.max(0, active - 1)) }
              const chosen = search.items[Math.max(0, active)]
              if (isCommitEnter(e) && showList && chosen) { e.preventDefault(); pick(chosen.code, chosen.name) } // 한글 조합 확정 Enter에서는 고르지 않음
            }}
            placeholder={open && crop ? crop.name : '작물 이름 (예: 고추, 배추, 벼)'}
            autoComplete="off"
            className={FLOW_INPUT_CLASS}
          />
          {open && query.trim() ? (
            <div className="absolute inset-x-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-border bg-popover shadow-[0_1px_3px_rgba(0,0,0,0.08),0_8px_24px_-8px_rgba(0,0,0,0.16)]">
              {search.searching ? <p className="px-4 py-3 text-body text-muted-foreground">찾는 중…</p>
                : search.items.length ? (
                  <ul ref={listRef} id={CROP_LIST_ID} role="listbox" aria-label="작물 검색 결과" className="max-h-72 overflow-y-auto py-1">
                    {search.items.map((item, index) => (
                      <li key={item.code} id={`${CROP_LIST_ID}-${index}`} role="option" aria-selected={index === active}
                        onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActiveIndex(index)} onClick={() => pick(item.code, item.name)}
                        className={cn('flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left text-body text-foreground', index === active ? 'bg-muted' : 'hover:bg-muted')}>
                        <span className="min-w-0 truncate">{item.name}</span>
                        <span className="shrink-0 text-label font-normal text-muted-foreground">{item.category}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="px-4 py-3 text-body text-muted-foreground">{search.failed ? '작물 목록을 불러오지 못했습니다.' : '맞는 작물이 없습니다. 이름을 줄여 보세요.'}</p>}
            </div>
          ) : null}
        </div>
      </FlowField>
      {crop?.code === '00000' ? (
        <FlowField label="쌀 품질">
          <SegmentedControl
            label="쌀 품질"
            value={state.riceQuality}
            onChange={(riceQuality) => setState((s) => ({ ...s, riceQuality }))}
            options={RICE_QUALITY.map((q) => ({ value: q.code, label: q.name.replace(/\(.*\)/, '') }))}
            className="w-full [&>button]:h-10 [&>button]:flex-1"
          />
        </FlowField>
      ) : null}
      <FlowField label="면적" htmlFor="fertilizer-area">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-2">
          <input id="fertilizer-area" type="number" inputMode="decimal" min={0} step="any" value={state.settings.areaValue}
            onChange={(e) => setSettings({ areaValue: e.target.value })} className={cn(FLOW_INPUT_CLASS, 'tabular-nums')} />
          <SegmentedControl<AreaUnit>
            label="면적 단위"
            value={state.settings.areaUnit}
            onChange={(areaUnit) => setSettings({ areaUnit })}
            options={AREA_UNITS.map((u) => ({ value: u.code, label: u.label }))}
            className="h-11 w-full items-center [&>button]:h-10 [&>button]:min-w-0 [&>button]:flex-1 [&>button]:px-1 max-md:h-12 max-md:[&>button]:h-11"
          />
        </div>
      </FlowField>
    </FlowNode>
  )
}

// ── ③ 처방 성분량

function PrescriptionNode({ state, setState, prescription, flow }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  prescription: ReturnType<typeof usePrescription>
  flow: ReturnType<typeof computeFertilizerFlow>
}) {
  const [editMix, setEditMix] = useState(false)
  const a = state.settings.animix
  const setMix = (key: keyof typeof a, value: string) => {
    const n = Math.max(0, Math.min(99, Math.round(Number(value) || 0)))
    setState((s) => ({ ...s, settings: { ...s.settings, animix: { ...s.settings.animix, [key]: n } } }))
  }
  const ok = prescription.status === 'ok'
  return (
    <FlowNode
      step={3}
      title="처방 성분량"
      icon={FlaskConical}
      hint="흙토람"
      done={ok}
      busy={prescription.status === 'loading'}
      result={ok && flow.perTenAre ? (
        <>
          <NutrientTable
            caption="처방 성분량(kg) — 10a당 밑거름·웃거름과 입력 면적 합계"
            unit="10a당 kg"
            rows={flow.perTenAre ? [
              { label: '밑거름', values: KINDS.map((k) => flow.perTenAre!.pre[k]) },
              { label: '웃거름', values: KINDS.map((k) => flow.perTenAre!.post[k]) },
              { label: `${flow.areaLabel} 합계`, values: KINDS.map((k) => flow.required[k]), strong: true },
            ] : []}
          />
        </>
      ) : prescription.status === 'loading' ? (
        <FlowWaiting>흙토람에서 처방을 받는 중…</FlowWaiting>
      ) : prescription.status === 'unsupported' ? (
        <FlowNote className="text-caution">{prescription.message}</FlowNote>
      ) : prescription.status === 'error' ? (
        <div className="grid gap-2">
          <FlowNote className="text-danger">{prescription.message}</FlowNote>
          <Action onClick={prescription.retry} className="justify-self-start">다시 받기</Action>
        </div>
      ) : <FlowWaiting>① 필지와 ② 작물을 고르면 바로 받습니다.</FlowWaiting>}
    >
      <FlowField
        label="가축분퇴비 혼합비(%)"
        aside={<Action onClick={() => setEditMix((v) => !v)} aria-expanded={editMix} className="-my-1.5 h-9">{editMix ? '닫기' : '바꾸기'}</Action>}
      >
        {editMix ? (
          <div className="grid grid-cols-4 gap-1.5">
            {([['cattl', '우분'], ['pig', '돈분'], ['chick', '계분'], ['sawdust', '톱밥']] as const).map(([key, label]) => (
              <label key={key} className="grid gap-1 text-label font-normal text-muted-foreground">
                {label}
                <input type="number" min={0} max={99} value={a[key]} onChange={(e) => setMix(key, e.target.value)} className={cn(FLOW_INPUT_CLASS, 'px-2 tabular-nums')} />
              </label>
            ))}
          </div>
        ) : (
          <p className="text-body text-foreground tabular-nums">우분 {a.cattl} · 돈분 {a.pig} · 계분 {a.chick} · 톱밥 {a.sawdust}</p>
        )}
      </FlowField>
    </FlowNode>
  )
}

// ── ④ 퇴비·유기자재

function OrganicNode({ state, setState, flow, data }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  flow: ReturnType<typeof computeFertilizerFlow>
  data: FertilizerPrescriptionItem | null
}) {
  const s = state.settings
  const set = (patch: Partial<FertilizerFlowSettings>) => setState((x) => ({ ...x, settings: { ...x.settings, ...patch } }))
  const prescribed = prescribedCompostKg(data, s.organicCode, flow.areaFactor)
  const onMaterial = (code: string) => {
    const preset = ORGANIC_MATERIAL_PRESETS.find((p) => p.code === code) ?? ORGANIC_MATERIAL_PRESETS[0]
    set({ organicCode: code, organicAvailability: preset.availabilityPercent, organicAmountKg: String(preset.defaultAmountKg), organicFollow: true })
  }
  return (
    <FlowNode
      foldOnMobile
      step={4}
      title="퇴비·유기자재"
      icon={Leaf}
      done={Boolean(data)}
      result={data ? (
        <>
          <NutrientTable
            caption="퇴비·유기자재가 내는 성분과 남은 필요량(kg)"
            rows={[
              { label: '필요량', values: KINDS.map((k) => flow.required[k]) },
              { label: `${flow.organic.preset.name}가 냄`, values: KINDS.map((k) => flow.organic.credit[k]) },
              { label: '남은 필요량', values: KINDS.map((k) => flow.remaining[k]), strong: true },
            ]}
          />
        </>
      ) : <FlowWaiting>③ 처방이 나오면 계산합니다.</FlowWaiting>}
    >
      <FlowField label="자재" htmlFor="fertilizer-organic">
        <select id="fertilizer-organic" value={s.organicCode} onChange={(e) => onMaterial(e.target.value)} className={cn(FLOW_INPUT_CLASS, 'cursor-pointer')}>
          {ORGANIC_MATERIAL_PRESETS.map((p) => <option key={p.code} value={p.code}>{p.name}{p.code === 'custom' ? '' : ` (N ${p.nPercent}·P ${p.pPercent}·K ${p.kPercent}%)`}</option>)}
        </select>
      </FlowField>
      {s.organicCode === 'custom' ? (
        <div className="grid grid-cols-3 gap-1.5">
          {KINDS.map((k) => (
            <label key={k} className="grid gap-1 text-label font-normal text-muted-foreground">
              {NUTRIENT_SHORT[k]} %
              <input type="number" min={0} max={100} step="0.1" value={s.organicCustom[k]}
                onChange={(e) => set({ organicCustom: { ...s.organicCustom, [k]: Number(e.target.value) || 0 } })} className={cn(FLOW_INPUT_CLASS, 'px-2 tabular-nums')} />
            </label>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
        <FlowField label="투입량(kg)" htmlFor="fertilizer-organic-kg">
          <input id="fertilizer-organic-kg" type="number" min={0} step="10" value={flow.organic.amountKg}
            onChange={(e) => set({ organicAmountKg: e.target.value, organicFollow: false })} className={cn(FLOW_INPUT_CLASS, 'tabular-nums')} />
        </FlowField>
        <FlowField label="이용률(%)" htmlFor="fertilizer-organic-rate">
          <input id="fertilizer-organic-rate" type="number" min={0} max={100} step="5" value={s.organicAvailability}
            onChange={(e) => set({ organicAvailability: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} className={cn(FLOW_INPUT_CLASS, 'tabular-nums')} />
        </FlowField>
      </div>
      {prescribed ? (
        <label className="-my-1 flex min-h-10 cursor-pointer items-center gap-2 text-label font-normal text-subtle">
          <input type="checkbox" checked={s.organicFollow} onChange={(e) => set({ organicFollow: e.target.checked, organicAmountKg: e.target.checked ? s.organicAmountKg : flow.organic.amountKg })} className="orfa-check" />
          흙토람 처방 퇴비량({Number(prescribed).toLocaleString('ko-KR')}kg) 따르기
        </label>
      ) : null}
    </FlowNode>
  )
}

// ── ⑤ 복합비료

function BlendNode({ state, setState, flow, ready }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  flow: ReturnType<typeof computeFertilizerFlow>
  ready: boolean
}) {
  const s = state.settings
  const set = (patch: Partial<FertilizerFlowSettings>) => setState((x) => ({ ...x, settings: { ...x.settings, ...patch } }))
  const onBlend = (code: string) => {
    const preset = BLENDED_FERTILIZER_PRESETS.find((p) => p.code === code)
    set({ blendCode: code, ...(preset && code !== 'custom' ? { blendCustom: { n: preset.nPercent, p: preset.pPercent, k: preset.kPercent } } : {}) })
  }
  const plan = flow.blend.plan
  const over = plan ? KINDS.filter((k) => plan.excess[k] > 0.05) : []
  return (
    <FlowNode
      foldOnMobile
      step={5}
      title="복합비료"
      icon={Blend}
      done={ready}
      result={!ready ? <FlowWaiting>③ 처방이 나오면 계산합니다.</FlowWaiting>
        : !flow.blend.used ? <FlowNote>복합비료 없이 ⑥ 단일 비료로 채웁니다.</FlowNote>
          : plan && plan.amountKg > 0 ? (
            <>
              <FlowValue>{formatFertilizerAmount(plan.amountKg)} kg <span className="text-body font-normal text-muted-foreground">{NUTRIENT_SHORT[plan.limitingKind]}에 맞춘 양</span></FlowValue>
              <NutrientTable
                caption="복합비료가 내는 성분과 그 뒤 남은 필요량(kg)"
                rows={[
                  { label: '복합비료가 냄', values: KINDS.map((k) => plan.supplied[k]) },
                  { label: '남은 필요량', values: KINDS.map((k) => plan.remaining[k]), strong: true },
                ]}
              />
              {over.length ? <FlowNote className="text-caution">{over.map((k) => `${NUTRIENT_SHORT[k]} ${kg(plan.excess[k])}kg`).join(' · ')} 넘침</FlowNote> : null}
            </>
          ) : <FlowNote>남은 필요량이 없어 넣지 않습니다.</FlowNote>}
    >
      <FlowField label="제품" htmlFor="fertilizer-blend">
        <select id="fertilizer-blend" value={s.blendCode} onChange={(e) => onBlend(e.target.value)} className={cn(FLOW_INPUT_CLASS, 'cursor-pointer')}>
          <option value={BLEND_NONE}>쓰지 않음</option>
          {BLENDED_FERTILIZER_PRESETS.filter((p) => !p.chemical).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
          <optgroup label={CHEMICAL_GROUP_LABEL}>
            {BLENDED_FERTILIZER_PRESETS.filter((p) => p.chemical).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </optgroup>
        </select>
      </FlowField>
      {s.blendCode === 'custom' ? (
        <div className="grid grid-cols-3 gap-1.5">
          {KINDS.map((k) => (
            <label key={k} className="grid gap-1 text-label font-normal text-muted-foreground">
              {NUTRIENT_SHORT[k]} %
              <input type="number" min={0} max={100} step="0.1" value={s.blendCustom[k]}
                onChange={(e) => set({ blendCustom: { ...s.blendCustom, [k]: Number(e.target.value) || 0 } })} className={cn(FLOW_INPUT_CLASS, 'px-2 tabular-nums')} />
            </label>
          ))}
        </div>
      ) : null}
      {ready && flow.blend.candidates.length ? (
        <FlowField label="남은 필요량에 잘 맞는 순">
          <ul className="grid gap-1">
            {shownBlendCandidates(flow.blend.candidates, s.blendCode).map((c) => (
              <li key={c.code}>
                <button type="button" aria-pressed={s.blendCode === c.code} onClick={() => onBlend(c.code)}
                  className={cn('flex min-h-10 w-full items-center justify-between gap-2 rounded-md border px-2.5 text-left text-label', s.blendCode === c.code ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-subtle hover:bg-muted')}>
                  <span className="min-w-0 truncate">{c.chemical || c.rank > 3 ? <span className={cn('mr-1', s.blendCode === c.code ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{c.chemical ? '화학비료' : `${c.rank}위`} ·</span> : null}{c.name.replace(' 예시', '')}</span>
                  <span className={cn('inline-flex shrink-0 items-center gap-1.5 tabular-nums font-semibold', s.blendCode === c.code ? 'text-primary-foreground' : 'text-foreground')}>
                    {s.blendCode === c.code ? <><Check className="size-4" aria-hidden="true" /><span className="sr-only">지금 고른 제품</span></> : null}{c.fitScore}점
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </FlowField>
      ) : null}
    </FlowNode>
  )
}

/** 고르기 목록에서 화학비료를 따로 묶는 이름. ⑤는 유기질 예시가 기본이라 화학비료는 직접 골라야 쓴다.
 *  ⑥은 기본값이 아직 이 묶음 안(요소·용성인비·황산가리)이다 — 유기 단일 자재 성분값이 정해지면 바꾼다(fertilizer-flow.ts). */
const CHEMICAL_GROUP_LABEL = '화학비료(일반 재배용)'

// ── ⑥ 단일 비료

function SingleNode({ state, setState, flow, ready }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  flow: ReturnType<typeof computeFertilizerFlow>
  ready: boolean
}) {
  const s = state.settings
  const set = (patch: Partial<FertilizerFlowSettings>) => setState((x) => ({ ...x, settings: { ...x.settings, ...patch } }))
  return (
    <FlowNode
      foldOnMobile
      step={6}
      title="단일 비료"
      icon={TestTubes}
      done={ready}
      result={ready ? (
        <dl className="grid gap-1 tabular-nums">
          {flow.products.rows.map((row) => (
            <div key={row.kind} className="flex items-baseline justify-between gap-2">
              <dt className="min-w-0 break-keep break-words text-label font-normal text-subtle">{row.label.replace(/ \(.*\)$/, '')}</dt>
              <dd className="shrink-0 text-subheading text-foreground">{row.value ?? '–'}<span className="ml-0.5 text-label font-normal text-muted-foreground">kg</span></dd>
            </div>
          ))}
          <FlowNote className="mt-1">{flow.blend.plan ? '복합비료 뒤 남은 양' : '유기자재 뒤 남은 양'}을 채웁니다</FlowNote>
        </dl>
      ) : <FlowWaiting>③ 처방이 나오면 계산합니다.</FlowWaiting>}
    >
      {KINDS.map((k) => (
        <div key={k} className={cn('grid gap-1.5', s.productCodes[k] === 'custom' ? 'grid-cols-[3.5rem_minmax(0,1fr)_4.5rem]' : 'grid-cols-[3.5rem_minmax(0,1fr)]')}>
          <label htmlFor={`fertilizer-product-${k}`} className="self-center text-label text-muted-foreground">{NUTRIENT_SHORT[k]}</label>
          <select id={`fertilizer-product-${k}`} value={s.productCodes[k]} onChange={(e) => set({ productCodes: { ...s.productCodes, [k]: e.target.value } })} className={cn(FLOW_INPUT_CLASS, 'cursor-pointer')}>
            {PRODUCT_FERTILIZER_PRESETS[k].filter((p) => !p.chemical).map((p) => <option key={p.code} value={p.code}>{p.code === 'custom' ? '직접 입력' : `${p.name} ${p.contentLabel.replace(/^[^ ]+ /, '')}`}</option>)}
            <optgroup label={CHEMICAL_GROUP_LABEL}>
              {PRODUCT_FERTILIZER_PRESETS[k].filter((p) => p.chemical).map((p) => <option key={p.code} value={p.code}>{`${p.name} ${p.contentLabel.replace(/^[^ ]+ /, '')}`}</option>)}
            </optgroup>
          </select>
          {s.productCodes[k] === 'custom' ? (
            <input type="number" min={0.1} max={100} step="0.1" aria-label={`${NUTRIENT_SHORT[k]} 성분 %`} value={s.productCustom[k]}
              onChange={(e) => set({ productCustom: { ...s.productCustom, [k]: Number(e.target.value) || 0 } })} className={cn(FLOW_INPUT_CLASS, 'px-2 tabular-nums')} />
          ) : null}
        </div>
      ))}
    </FlowNode>
  )
}

// ── 휴대폰: 결과가 나오면 맨 위에 준비물 한 줄 + ⑦로 내려가기

const PREP_NODE_ID = 'fertilizer-prep'

function MobileResultJump({ flow, data, state }: {
  flow: ReturnType<typeof computeFertilizerFlow>
  data: FertilizerPrescriptionItem
  state: FlowState
}) {
  const items = prepItems(flow, state.settings)
  const go = async () => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const node = document.getElementById(PREP_NODE_ID)
    if (!node) return
    // 스크롤이 끝난 뒤(약속을 주는 브라우저) ⑦ 제목으로 포커스를 옮겨, 다음 Tab이 ⑦에서 이어지게 한다.
    // 약속이 없는 브라우저는 바로 넘어가고, preventScroll 이라 부드러운 스크롤을 끊지 않는다.
    await (node.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' }) as unknown)
    document.getElementById(`${PREP_NODE_ID}-title`)?.focus({ preventScroll: true })
  }
  return (
    <div className="mb-4 grid gap-2 rounded-xl border border-border bg-card px-4 py-3 md:hidden">
      <p className="text-label text-muted-foreground">{data.crop_name} · {flow.areaLabel} 준비물</p>
      {items.length ? (
        <ul className="grid gap-0.5">
          {items.map((item) => (
            <li key={`${item.kind}-${item.name}`} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-keep break-words text-body text-foreground">{item.name.replace(/ \(.*\)$/, '')}</span>
              <span className="shrink-0 text-body font-semibold tabular-nums text-foreground">{formatFertilizerAmount(item.amountKg)}<span className="ml-0.5 text-label font-normal text-muted-foreground">kg</span></span>
            </li>
          ))}
        </ul>
      ) : <p className="text-body text-foreground">더 넣을 비료가 없습니다.</p>}
      <Action onClick={() => void go()} className="justify-self-start">⑦ 준비할 것 · 시기 보기<ArrowDown aria-hidden="true" /></Action>
    </div>
  )
}

// ── ⑦ 준비할 것

const SOURCE_COLORS = { organic: 'var(--orfa-success)', blend: 'var(--orfa-brand)', single: 'var(--orfa-line-strong)' }

function CoverageBars({ flow }: { flow: ReturnType<typeof computeFertilizerFlow> }) {
  const rows = coverage(flow)
  return (
    <div className="grid gap-2.5">
      {rows.map((row) => {
        const total = Math.max(row.required, row.organic + row.blend + row.single, 0.0001)
        const pct = (v: number) => `${(v / total) * 100}%`
        const short = Math.max(row.required - row.organic - row.blend - row.single, 0)
        return (
          <div key={row.kind} className="grid gap-1">
            <div className="flex items-baseline justify-between gap-2 text-label">
              <span className="font-medium text-foreground">{NUTRIENT_LABELS[row.kind]}</span>
              <span className="font-normal tabular-nums text-muted-foreground">필요 {kg(row.required)}kg{row.over > 0.05 ? <span className="text-caution"> · {kg(row.over)}kg 넘침</span> : short > 0.05 ? <span className="text-caution"> · {kg(short)}kg 모자람</span> : null}</span>
            </div>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${NUTRIENT_SHORT[row.kind]} 필요량 ${kg(row.required)}kg 중 유기자재 ${kg(row.organic)}, 복합비료 ${kg(row.blend)}, 단일 비료 ${kg(row.single)}`}>
              <span style={{ width: pct(row.organic), background: SOURCE_COLORS.organic }} />
              <span style={{ width: pct(row.blend), background: SOURCE_COLORS.blend }} />
              <span style={{ width: pct(row.single), background: SOURCE_COLORS.single }} />
            </div>
          </div>
        )
      })}
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-label font-normal text-muted-foreground">
        {([['organic', '유기자재'], ['blend', '복합비료'], ['single', '단일 비료']] as const).map(([key, label]) => (
          <span key={key} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: SOURCE_COLORS[key] }} />{label}</span>
        ))}
      </p>
    </div>
  )
}

function shareText(state: FlowState, flow: ReturnType<typeof computeFertilizerFlow>, data: FertilizerPrescriptionItem, parcel: SoilParcel | null) {
  return buildFertilizerShareText({
    data,
    soil: parcel,
    soilAddress: state.region?.label ?? '',
    areaLabel: flow.areaLabel,
    areaMultiplierLabel: flow.areaMultiplierLabel,
    organicMaterialName: flow.organic.preset.name,
    organicAmountKg: flow.organic.amountKg,
    organicAvailability: state.settings.organicAvailability,
    required: flow.required,
    organicCredit: flow.organic.credit,
    remaining: flow.remaining,
    productLabels: flow.products.labels,
    productAmounts: { n: flow.products.rows[0].value, p: flow.products.rows[1].value, k: flow.products.rows[2].value },
    blendedName: flow.blend.name,
    blendedPlan: flow.blend.plan,
  })
}

function PrepNode({ state, setState, flow, data, parcel, onPrint, onSaved }: {
  state: FlowState
  setState: (fn: (s: FlowState) => FlowState) => void
  flow: ReturnType<typeof computeFertilizerFlow>
  data: FertilizerPrescriptionItem | null
  parcel: SoilParcel | null
  onPrint: () => void
  onSaved: (records: FertilizerShareRecord[]) => void
}) {
  const [notice, setNotice] = useState('')
  // 같은 알림을 또 띄우면 화면 읽기 프로그램이 건너뛴다 — 보이지 않는 띄어쓰기(\u00A0)를 붙여 다르게 만든다
  const say = (message: string) => setNotice((prev) => (prev === message ? `${message}\u00A0` : message))
  const items = prepItems(flow, state.settings)
  const startDate = state.startDate || defaultPlantingDate()
  const copy = async () => {
    if (!data) return
    const text = shareText(state, flow, data, parcel)
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard')
      await navigator.clipboard.writeText(text)
      say('요약을 복사했습니다.')
    } catch {
      say('이 브라우저는 복사를 막아 두었습니다. 처방서 인쇄를 써 주세요.')
    }
  }
  const save = () => {
    if (!data) return
    try {
      onSaved(saveFertilizerShareRecord({
        id: makeFertilizerShareRecordId(),
        title: `${data.crop_name} · ${flow.areaLabel}`,
        cropName: data.crop_name,
        address: data.address || parcel?.address || state.region?.label || '',
        areaLabel: flow.areaLabel,
        savedAt: new Date().toISOString(),
        summary: shareText(state, flow, data, parcel),
      }))
      say('이 기기 브라우저에 저장했습니다(최근 5개).')
    } catch {
      say('브라우저 저장 공간을 쓸 수 없습니다. 처방서 인쇄를 써 주세요.')
    }
  }
  const schedule = [
    { label: '퇴비·유기자재 섞기', when: schedulePeriod(startDate, -21, -14), passed: schedulePassed(startDate, -14) },
    { label: '밑거름 넣기', when: schedulePeriod(startDate, -7, 0), passed: schedulePassed(startDate, 0) },
    { label: '웃거름 나눠 주기', when: schedulePeriod(startDate, 14, 28), passed: schedulePassed(startDate, 28) },
  ]
  return (
    <FlowNode
      id={PREP_NODE_ID}
      step={7}
      title="준비할 것"
      icon={ClipboardList}
      wide
      hint={data ? `${data.crop_name} · ${flow.areaLabel}` : undefined}
      done={Boolean(data)}
      result={data ? (
        <div className="@container">
        <div className="grid gap-x-8 gap-y-5 @[46rem]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.9fr)]">
          <div className="grid content-start gap-1">
            <h3 className="text-label text-muted-foreground">준비물</h3>
            {items.length ? (
              <ul className="divide-y divide-border/70">
                {items.map((item) => (
                  <li key={`${item.kind}-${item.name}`} className="flex items-baseline justify-between gap-3 py-2">
                    {/* 상품 이름은 사러 갈 때 그대로 봐야 하므로 자르지 않고 낱말 단위로 줄을 바꾼다(merged #78) */}
                    <span className="min-w-0">
                      <span className="block break-keep break-words text-body font-medium text-foreground">{item.name.replace(/ \(.*\)$/, '')}</span>
                      <span className="text-label font-normal text-muted-foreground">{item.kind} · {item.note}</span>
                    </span>
                    <span className="shrink-0 text-heading tabular-nums text-foreground">{formatFertilizerAmount(item.amountKg)}<span className="ml-0.5 text-label font-normal text-muted-foreground">kg</span></span>
                  </li>
                ))}
              </ul>
            ) : <FlowNote>더 넣을 비료가 없습니다.</FlowNote>}
          </div>
          <div className="grid content-start gap-2">
            <h3 className="text-label text-muted-foreground">성분별로 무엇이 채우나</h3>
            <CoverageBars flow={flow} />
          </div>
          <div className="grid content-start gap-2">
            <h3 className="text-label text-muted-foreground">언제</h3>
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
              <span aria-hidden="true" className="text-label font-normal text-subtle">심는 날{state.startDate ? '' : '(예정)'}</span>
              <DatePicker id="fertilizer-start" label="심는 날" value={startDate} onChange={(startDate) => setState((s) => ({ ...s, startDate }))} className="w-full" />
            </div>
            <ul className="grid gap-1">
              {schedule.map((row) => (
                <li key={row.label} className="flex items-baseline justify-between gap-2 text-label">
                  <span className="font-normal text-subtle">{row.label}</span>
                  <span className={cn('shrink-0 tabular-nums', row.passed ? 'text-muted-foreground' : 'text-foreground')}>
                    {row.when}{row.passed ? <span className="ml-1">(지남)</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-1">
              <div className="flex flex-wrap gap-2">
                <Action variant="primary" onClick={onPrint}><Printer aria-hidden="true" />처방서 인쇄</Action>
                <Action onClick={() => void copy()}><Copy aria-hidden="true" />요약 복사</Action>
                <Action onClick={save}><Save aria-hidden="true" />이 기기에 저장</Action>
              </div>
              {/* 알림 칸은 늘 두고 글만 바꾼다(처음부터 글이 든 채 생기는 알림 칸은 읽히지 않을 때가 많다). 비어 있으면 높이·간격 0 */}
              <p role="status" className={cn('text-label font-normal text-muted-foreground', notice && 'mt-2')}>{notice}</p>
            </div>
          </div>
        </div>
        </div>
      ) : <FlowWaiting>③ 처방이 나오면 준비물·양·시기를 정리합니다.</FlowWaiting>}
    />
  )
}

/** 이 기기에 저장한 처방 — 요약 글을 펼쳐 보고 복사하거나 지운다. 지우면 5초 되돌리기(부모 FertilizerFlow가 숨김·실제 삭제를 맡음) */
function SavedRecords({ records, pendingMessage, onRemove, onUndo, onPause, onResume }: {
  records: FertilizerShareRecord[]
  pendingMessage: string | null
  onRemove: (record: FertilizerShareRecord, event: MouseEvent) => void
  onUndo: (event: MouseEvent) => void
  onPause: () => void
  onResume: () => void
}) {
  return (
    <Disclosure summary={`이 기기에 저장한 처방 ${records.length}개`} className="mt-6">
      <UndoStatus
        id="fertilizer-saved-undo"
        message={pendingMessage}
        onUndo={onUndo}
        onPause={onPause}
        onResume={onResume}
        className="text-label font-normal text-muted-foreground"
        pendingClassName={records.length ? 'mb-3' : undefined}
        buttonClassName="text-label text-foreground hover:bg-muted"
      />
      <ul className="divide-y divide-border">
        {records.map((record) => (
          <li key={record.id} className="py-3 first:pt-0 last:pb-0">
            {/* 지우기 단추는 <summary> 밖에 둔다 — summary 는 단추로 읽혀, 안에 든 단추에 닿기 어렵다. 모양은 예전처럼 줄 오른쪽 */}
            <div className="relative">
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 pr-13 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">
                    <span className="block truncate text-body font-medium text-foreground">{record.title}</span>
                    <span className="block truncate text-label font-normal text-muted-foreground">{record.address} · {new Date(record.savedAt).toLocaleDateString('ko-KR')}</span>
                  </span>
                </summary>
                <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-muted p-3 text-label font-normal text-foreground">{record.summary}</pre>
              </details>
              <button type="button" aria-label={`${record.title} 저장 기록 지우기`} data-saved-delete={record.id}
                onClick={(event) => onRemove(record, event)}
                className="absolute right-0 top-[calc((max(2.75rem,var(--text-body)*var(--text-body--line-height)+var(--text-label)*var(--text-label--line-height))-2.5rem)/2)] inline-flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-danger">
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}

export default function FertilizerFlow() {
  const [state, setState] = useFlowState()
  const farms = useFarms()

  // 처음 열면(고른 리 없음) 내 농장의 리로 시작한다
  const farmRegion = farms.active?.soil ?? null
  useEffect(() => {
    if (!state.region && farmRegion) setState((s) => (s.region ? s : { ...s, region: { code: farmRegion.code, label: farmRegion.label } }))
  }, [farmRegion, state.region, setState])

  const parcels = useSoilParcels(state.region)
  const parcel = parcels.status === 'ok' ? parcels.parcels.find((p) => parcelKey(p) === state.parcel) ?? null : null

  // 필지를 아직 안 골랐으면: 내 농장에 담은 필지 → 그 리에 필지가 하나뿐이면 그 필지
  const farm = state.region ? farms.findBySoil(state.region.code) : null
  useEffect(() => {
    if (parcels.status !== 'ok' || parcel) return
    const pinned = farm ? parcels.parcels.find((p) => farm.lots.includes(p.lot)) : undefined
    const only = parcels.parcels.length === 1 ? parcels.parcels[0] : undefined
    const pick = pinned ?? only
    if (pick) setState((s) => ({ ...s, parcel: parcelKey(pick) }))
  }, [parcels, parcel, farm, setState])

  const a = state.settings.animix
  const pnu = parcel?.pnu_code ?? ''
  const crop = state.crop
  const params = useMemo<PrescriptionParams | null>(() => (pnu && crop ? {
    pnuCode: pnu,
    cropCode: crop.code,
    riceQltCode: state.riceQuality,
    animixRatioCattl: a.cattl,
    animixRatioPig: a.pig,
    animixRatioChick: a.chick,
    animixRatioSawdust: a.sawdust,
  } : null), [pnu, crop, state.riceQuality, a.cattl, a.pig, a.chick, a.sawdust])
  const prescription = usePrescription(params)
  const data = prescription.status === 'ok' ? prescription.item : null
  const flow = useMemo(() => computeFertilizerFlow(data, state.settings), [data, state.settings])
  const ready = Boolean(data)

  const [saved, setSaved] = useState<FertilizerShareRecord[]>(readFertilizerShareRecords)
  // 저장한 처방 지우기는 확인 창 대신 5초 되돌리기(merged #37): 바로 숨기고 5초 뒤(또는 다른 것을 지우거나 화면·탭을 떠날 때) 저장소에서 지운다
  const savedUndo = useUndoableRemoval(({ id }) => {
    try { setSaved(removeFertilizerShareRecord(id)) } catch { /* 저장 공간을 못 쓰면 그대로 */ }
  })
  const shownSaved = saved.filter((record) => record.id !== savedUndo.pending?.id)
  const removeSaved = (record: FertilizerShareRecord, event: MouseEvent) => {
    savedUndo.controller.remove({ id: record.id, label: '저장한 처방을 지웠습니다' })
    if (isKeyboardActivation(event)) focusUndoButton('fertilizer-saved-undo')
  }
  const undoRemoveSaved = (event: MouseEvent) => {
    const restored = savedUndo.controller.undo()
    if (restored && isKeyboardActivation(event)) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-saved-delete="${CSS.escape(restored.id)}"]`)?.focus())
    }
  }
  const canvasRef = useRef<HTMLDivElement>(null)
  const version = [state.region?.code, state.parcel, state.crop?.code, prescription.status, state.settings.blendCode, state.settings.organicCode, parcels.status].join(':')

  const print = () => {
    const cleanup = () => document.body.classList.remove('orfa-print-fertilizer')
    document.body.classList.add('orfa-print-fertilizer')
    window.addEventListener('afterprint', cleanup, { once: true })
    window.print()
    window.setTimeout(cleanup, 1000)
  }

  return (
    <>
      {data ? <MobileResultJump flow={flow} data={data} state={state} /> : null}
      <div ref={canvasRef} data-testid="fertilizer-flow" className="orfa-flow-canvas @container relative">
        <FlowEdges containerRef={canvasRef} version={version} />
        <div className="relative grid grid-cols-1 gap-x-12 gap-y-10 @[40rem]:grid-cols-2 @[62rem]:grid-cols-3">
          <ParcelNode state={state} setState={setState} parcels={parcels} parcel={parcel} farms={farms} />
          <CropNode state={state} setState={setState} flowArea={{ factor: flow.areaFactor, label: flow.areaLabel, multiplier: flow.areaMultiplierLabel }} />
          <PrescriptionNode state={state} setState={setState} prescription={prescription} flow={flow} />
          <OrganicNode state={state} setState={setState} flow={flow} data={data} />
          <BlendNode state={state} setState={setState} flow={flow} ready={ready} />
          <SingleNode state={state} setState={setState} flow={flow} ready={ready} />
          <PrepNode state={state} setState={setState} flow={flow} data={data} parcel={parcel} onPrint={print} onSaved={setSaved} />
        </div>
      </div>

      {saved.length ? (
        <SavedRecords
          records={shownSaved}
          pendingMessage={savedUndo.pending?.label ?? null}
          onRemove={removeSaved}
          onUndo={undoRemoveSaved}
          onPause={savedUndo.controller.pause}
          onResume={savedUndo.controller.resume}
        />
      ) : null}

      {data ? (
        <>
          <Disclosure summary="계산 근거 자세히 보기" className="mt-6">
            <PrescriptionResultSection
              data={data}
              selectedSoil={parcel}
              soilAddress={state.region?.label ?? ''}
              areaValue={state.settings.areaValue}
              areaUnit={state.settings.areaUnit}
              areaFactor={flow.areaFactor}
              areaMultiplierLabel={flow.areaMultiplierLabel}
              nProductLabel={flow.products.labels.n}
              pProductLabel={flow.products.labels.p}
              kProductLabel={flow.products.labels.k}
              nContentPercent={flow.products.contents.n}
              pContentPercent={flow.products.contents.p}
              kContentPercent={flow.products.contents.k}
              organicMaterialPreset={flow.organic.preset}
              organicAmountKg={flow.organic.amountKg}
              organicContent={flow.organic.content}
              organicAvailability={state.settings.organicAvailability}
              requiredN={flow.required.n}
              requiredP={flow.required.p}
              requiredK={flow.required.k}
              organicCreditN={flow.organic.credit.n}
              organicCreditP={flow.organic.credit.p}
              organicCreditK={flow.organic.credit.k}
              remainingN={flow.remaining.n}
              remainingP={flow.remaining.p}
              remainingK={flow.remaining.k}
              blendedPlan={flow.blend.plan}
              blendedFertilizerPreset={flow.blend.preset ?? BLENDED_FERTILIZER_PRESETS[0]}
              blendedContent={flow.blend.content ?? { n: 0, p: 0, k: 0 }}
              blendedCandidatePlans={flow.blend.candidates}
              blendedFertilizerCode={state.settings.blendCode}
              handleBlendedFertilizerChange={(code) => setState((s) => ({ ...s, settings: { ...s.settings, blendCode: code } }))}
            />
          </Disclosure>
          <FertilizerPrintSheet
            data={data}
            soil={parcel}
            soilAddress={state.region?.label ?? ''}
            areaLabel={flow.areaLabel}
            areaMultiplierLabel={flow.areaMultiplierLabel}
            blendedName={flow.blend.name}
            blendedPlan={flow.blend.plan}
            singleProductRows={flow.products.rows}
            compostPrepRows={flow.compostRows}
            organicMaterialName={flow.organic.preset.name}
            organicAmountKg={flow.organic.amountKg}
            organicAvailability={state.settings.organicAvailability}
            cultivationStartDate={state.startDate || defaultPlantingDate()}
            required={flow.required}
            remaining={flow.remaining}
            onPrint={print}
          />
        </>
      ) : null}
    </>
  )
}
