import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { ChevronDown, Trash2 } from 'lucide-react'
import {
  fetchFarmWorkGroups,
  fetchFarmWorkRecommendations,
  fetchFarmWorkSchedules,
  type FarmWorkGroup,
  type FarmWorkSchedule,
  type FarmWorkTask,
} from '@/api/dashboard'
import { WORK_TYPES, createRecordId, getDiaryStorageKey, parseRecords, type DiaryFormState, type FarmDiaryRecord } from '@/lib/diary-records'
import { kstTodayIso } from '@/lib/kst-date'
import { cn } from '@/lib/utils'
import { focusUndoButton, useUndoableRemoval } from '@/lib/use-undoable-removal'
import { isKeyboardActivation } from '@/components/layout/conversation-focus'
import { UndoStatus } from '@/components/common/UndoStatus'
import { useFarms } from '../farm/use-farms'
import DiaryActivityCalendar from './DiaryActivityCalendar'
import { Action, Card, DatePicker, EmptyState, PageFrame, SourceNote } from '../system'

/** 작물 칸 고르기 후보(자유 입력도 됨) — 지난 기록의 작물이 앞에 온다 */
const COMMON_CROPS = ['벼', '고추', '배추', '무', '마늘', '양파', '감자', '고구마', '콩', '옥수수', '들깨', '참깨', '딸기', '토마토', '오이', '상추', '사과', '배', '포도', '복숭아']

/** 꼭 적을 칸(나머지는 '선택'으로 표시) */
const REQUIRED_DIARY_FIELDS = ['workDate', 'workType', 'crop', 'fieldRegion', 'workContent'] as const
const DIARY_FIELD_LABEL: Record<(typeof REQUIRED_DIARY_FIELDS)[number], string> = {
  workDate: '날짜', workType: '작업 종류', crop: '작물', fieldRegion: '필지·지역', workContent: '작업 내용',
}


function createEmptyForm(): DiaryFormState {
  return {
    workDate: kstTodayIso(),
    crop: '',
    fieldRegion: '',
    workType: WORK_TYPES[0],
    workContent: '',
    materials: '',
    weatherNote: '',
    memo: '',
    photoMemo: '',
  }
}

function formatDiaryDate(dateString: string) {
  const date = new Date(`${dateString}T00:00:00`)
  if (Number.isNaN(date.getTime())) return dateString

  return new Intl.DateTimeFormat('ko-KR', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(date)
}

function sortRecords(records: FarmDiaryRecord[]) {
  return [...records].sort((a, b) => {
    const dateCompare = b.workDate.localeCompare(a.workDate)
    if (dateCompare !== 0) return dateCompare
    return b.createdAt.localeCompare(a.createdAt)
  })
}

function inferWorkType(workName: string) {
  if (/파종|정식|모내기|이앙/.test(workName)) return '파종·정식'
  if (/관수|물|배수/.test(workName)) return '관수'
  if (/거름|비료|퇴비|자재/.test(workName)) return '비료·자재'
  if (/방제|병해충|예찰|살포/.test(workName)) return '병해충 방제'
  if (/제초|김매기|관리/.test(workName)) return '제초·관리'
  if (/수확|출하/.test(workName)) return '수확·출하'
  return '기타'
}

function buildSuggestedWorkContent(task: FarmWorkTask) {
  const periodText = task.period ? ` (${task.period})` : ''
  return `${task.workName}${periodText}`
}

function isFarmWorkSuccess(status?: string) {
  return status === 'ok'
}

export default function FarmDiaryPage() {
  const storageKey = useMemo(() => getDiaryStorageKey(), [])
  const [form, setForm] = useState<DiaryFormState>(() => createEmptyForm())
  // 저장된 기록은 첫 그림부터 — 예전엔 '기록 0건 · 아직 기록이 없습니다'를 한 번 그린 뒤 기록으로 바뀌었다(2026-11 새로고침 전수 조사)
  const [records, setRecords] = useState<FarmDiaryRecord[]>(() => {
    if (!storageKey) return []
    try { return parseRecords(localStorage.getItem(storageKey)) } catch { return [] }
  })
  const farmList = useFarms().farms
  const [hasLoaded, setHasLoaded] = useState(false)
  // 저장할 때 비어 있던 꼭 적을 칸 — 칸 테두리를 빨갛게 하고 첫 칸으로 초점을 옮긴다(브라우저 영어 말풍선 대신).
  // 칸을 고치면 그 칸만 빠진다(다른 빈 칸은 그대로 빨갛게). 오류 문구는 빈 칸마다 aria-describedby로 이어 읽힌다.
  const [missingFields, setMissingFields] = useState<string[]>([])
  const formError = missingFields.length
    ? `${REQUIRED_DIARY_FIELDS.filter((field) => missingFields.includes(field)).map((field) => DIARY_FIELD_LABEL[field]).join(', ')} 칸을 채워 주세요.`
    : ''
  const [saveMessage, setSaveMessage] = useState('')
  const [storageWarning, setStorageWarning] = useState('')
  const [farmWorkGroups, setFarmWorkGroups] = useState<FarmWorkGroup[]>([])
  const [farmWorkSchedules, setFarmWorkSchedules] = useState<FarmWorkSchedule[]>([])
  const [selectedFarmWorkGroup, setSelectedFarmWorkGroup] = useState('')
  const [selectedFarmWorkSchedule, setSelectedFarmWorkSchedule] = useState('')
  const [farmWorkTasks, setFarmWorkTasks] = useState<FarmWorkTask[]>([])
  const [farmWorkMessage, setFarmWorkMessage] = useState('')
  const [farmWorkError, setFarmWorkError] = useState('')
  const [isLoadingGroups, setIsLoadingGroups] = useState(false)
  const [isLoadingSchedules, setIsLoadingSchedules] = useState(false)
  const [isLoadingFarmWorkTasks, setIsLoadingFarmWorkTasks] = useState(false)

  useEffect(() => {
    if (!storageKey) {
      setHasLoaded(true)
      setStorageWarning('이 기기의 저장공간을 사용할 수 없어 새로고침 후 기록이 남지 않을 수 있습니다.')
      return
    }

    try {
      setRecords(parseRecords(localStorage.getItem(storageKey)))
    } catch {
      setStorageWarning('저장된 일지를 불러오지 못했습니다. 새 기록은 이 화면에서 계속 작성할 수 있습니다.')
    } finally {
      setHasLoaded(true)
    }
  }, [storageKey])

  useEffect(() => {
    if (!hasLoaded || !storageKey) return

    try {
      localStorage.setItem(storageKey, JSON.stringify(records))
      setStorageWarning('')
    } catch {
      setStorageWarning('이 기기의 저장공간에 기록을 남기지 못했습니다. 필요한 내용은 따로 보관해 주세요.')
    }
  }, [hasLoaded, records, storageKey])

  useEffect(() => {
    let cancelled = false
    setIsLoadingGroups(true)
    setFarmWorkError('')

    fetchFarmWorkGroups()
      .then((response) => {
        if (cancelled) return
        const items = Array.isArray(response.items) ? response.items.filter((item) => item.name) : []
        setFarmWorkGroups(items)
        setFarmWorkMessage(isFarmWorkSuccess(response.status) ? response.message || '' : '')
        if (!isFarmWorkSuccess(response.status) && response.message) {
          setFarmWorkError(response.message)
        }
        if (items.length) {
          setSelectedFarmWorkGroup((current) => current || items[0].name)
        }
      })
      .catch(() => {
        if (!cancelled) setFarmWorkError('농사로 기준 작업을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.')
      })
      .finally(() => {
        if (!cancelled) setIsLoadingGroups(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!selectedFarmWorkGroup) return

    let cancelled = false
    setIsLoadingSchedules(true)
    setFarmWorkSchedules([])
    setSelectedFarmWorkSchedule('')
    setFarmWorkTasks([])
    setFarmWorkError('')

    fetchFarmWorkSchedules(selectedFarmWorkGroup)
      .then((response) => {
        if (cancelled) return
        const items = Array.isArray(response.items) ? response.items.filter((item) => item.title) : []
        setFarmWorkSchedules(items)
        setFarmWorkMessage(isFarmWorkSuccess(response.status) ? response.message || '' : '')
        if (!isFarmWorkSuccess(response.status) && response.message) {
          setFarmWorkError(response.message)
        }
        if (items.length) {
          setSelectedFarmWorkSchedule(items[0].title)
        }
      })
      .catch(() => {
        if (!cancelled) setFarmWorkError('선택한 작목 분야의 재배 일정을 불러오지 못했습니다.')
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSchedules(false)
      })

    return () => {
      cancelled = true
    }
  }, [selectedFarmWorkGroup])

  useEffect(() => {
    if (!selectedFarmWorkGroup || !selectedFarmWorkSchedule || !form.workDate) return

    let cancelled = false
    setIsLoadingFarmWorkTasks(true)
    setFarmWorkError('')

    fetchFarmWorkRecommendations({
      group: selectedFarmWorkGroup,
      schedule: selectedFarmWorkSchedule,
      date: form.workDate,
    })
      .then((response) => {
        if (cancelled) return
        const tasks = Array.isArray(response.tasks) ? response.tasks : []
        setFarmWorkTasks(tasks)
        setFarmWorkMessage(isFarmWorkSuccess(response.status) ? response.message || '' : '')
        if (!isFarmWorkSuccess(response.status) && response.message) {
          setFarmWorkError(response.message)
        }
      })
      .catch(() => {
        if (!cancelled) setFarmWorkError('오늘 시기의 농작업 기준을 불러오지 못했습니다.')
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFarmWorkTasks(false)
      })

    return () => {
      cancelled = true
    }
  }, [form.workDate, selectedFarmWorkGroup, selectedFarmWorkSchedule])

  // 지우기는 확인 창 대신 5초 되돌리기(merged #37): 바로 숨기고, 5초 뒤(또는 다른 기록을 지우거나 화면·탭을 떠날 때) 저장소에서 지운다.
  // 되돌리면 아무것도 지우지 않았으니 제자리에 그대로 다시 보인다. 화면이 사라진 뒤에도 지워지게 저장소에 바로 쓴다.
  const recordsRef = useRef(records)
  useEffect(() => {
    recordsRef.current = records
  }, [records])
  const diaryUndo = useUndoableRemoval(({ id }) => {
    const next = recordsRef.current.filter((record) => record.id !== id)
    recordsRef.current = next
    setRecords((current) => current.filter((record) => record.id !== id))
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* 저장 공간을 못 쓰면 화면에서만 */ }
    }
  })
  const hiddenRecordId = diaryUndo.pending?.id
  const shownRecords = useMemo(() => records.filter((record) => record.id !== hiddenRecordId), [records, hiddenRecordId])

  const recentRecords = useMemo(() => sortRecords(shownRecords), [shownRecords])
  // 기록 달력에서 고른 날(없으면 전체). 그날 기록이 지워지면 자동으로 전체로 돌아간다
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const recordDates = useMemo(() => shownRecords.map((record) => record.workDate), [shownRecords])
  const activeDate = pickedDate && shownRecords.some((record) => record.workDate === pickedDate) ? pickedDate : null
  const listedRecords = useMemo(
    () => (activeDate ? recentRecords.filter((record) => record.workDate === activeDate) : recentRecords),
    [activeDate, recentRecords],
  )
  const currentFarmWorkTasks = useMemo(() => farmWorkTasks.filter((task) => task.isCurrent), [farmWorkTasks])
  const visibleFarmWorkTasks = currentFarmWorkTasks.length ? currentFarmWorkTasks : farmWorkTasks.slice(0, 3)

  const updateField = (field: keyof DiaryFormState, value: string) => {
    setForm((current) => ({ ...current, [field]: value }))
    if (value.trim()) setMissingFields((current) => (current.includes(field) ? current.filter((name) => name !== field) : current))
    setSaveMessage('')
  }

  const resetForm = () => {
    setForm(createEmptyForm())
    setMissingFields([])
    setSaveMessage('')
  }

  const applySuggestedTask = (task: FarmWorkTask) => {
    const suggestedContent = buildSuggestedWorkContent(task)
    setForm((current) => ({
      ...current,
      crop: current.crop || task.crop || selectedFarmWorkGroup,
      workType: inferWorkType(task.workName),
      workContent: current.workContent
        ? `${current.workContent.trim()}\n${suggestedContent}`
        : suggestedContent,
    }))
    setMissingFields([])
    setSaveMessage('추천 작업을 작업 내용에 넣었습니다. 필요한 내용은 수정해서 저장해 주세요.')
  }

  const saveRecord = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const nextForm = {
      ...form,
      crop: form.crop.trim(),
      fieldRegion: form.fieldRegion.trim(),
      workContent: form.workContent.trim(),
      materials: form.materials.trim(),
      weatherNote: form.weatherNote.trim(),
      memo: form.memo.trim(),
      photoMemo: form.photoMemo.trim(),
    }

    const missing = REQUIRED_DIARY_FIELDS.filter((field) => !nextForm[field])
    if (missing.length) {
      setMissingFields(missing)
      window.setTimeout(() => document.getElementById(`diary-${missing[0]}`)?.focus(), 0)
      return
    }

    const now = new Date().toISOString()
    const nextRecord: FarmDiaryRecord = {
      ...nextForm,
      id: createRecordId(),
      createdAt: now,
      updatedAt: now,
    }

    setRecords((current) => [nextRecord, ...current])
    setForm(createEmptyForm())
    setSaveMessage('영농 일지를 최근 기록에 저장했습니다.')
  }

  const deleteRecord = (recordId: string, event: MouseEvent) => {
    diaryUndo.controller.remove({ id: recordId, label: '일지를 지웠습니다' })
    setSaveMessage('')
    // 키보드로 지웠으면 사라진 단추 대신 '되돌리기'로 초점을 옮긴다
    if (isKeyboardActivation(event)) focusUndoButton('diary-undo')
  }

  const undoDeleteRecord = (event: MouseEvent) => {
    const restored = diaryUndo.controller.undo()
    if (restored && isKeyboardActivation(event)) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-diary-delete="${CSS.escape(restored.id)}"]`)?.focus())
    }
  }

  const inputClass = 'orfa-control h-11 w-full rounded-lg border border-border bg-background px-3 text-body text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
  const labelClass = 'grid min-w-0 gap-1.5 text-label text-muted-foreground'
  const invalid = (field: string) => missingFields.includes(field)
  // 빈 칸에만 오류 표시를 잇는다(aria-invalid + aria-describedby → 아래 오류 문구)
  const errorProps = (field: string) => (invalid(field) ? { 'aria-invalid': true, 'aria-describedby': 'diary-form-error' } : {})
  // 작물·필지는 적던 값과 내 농장에서 고르게(자유 입력도 그대로) — 같은 작물을 '고추'·'고 추'로 따로 적지 않게
  const cropOptions = [...new Set([...records.map((r) => r.crop).filter(Boolean), ...COMMON_CROPS])].slice(0, 40)
  const fieldOptions = [...new Set([
    ...records.map((r) => r.fieldRegion).filter(Boolean),
    ...farmList.flatMap((f) => [f.name, ...f.lots.map((lot) => `${f.name} ${lot}`)]),
  ])].slice(0, 40)
  const fieldClass = (field: string) => cn(inputClass, invalid(field) && 'border-danger!')
  const optional = <span className="font-normal"> (선택)</span>

  return (
    <PageFrame title="영농 일지" description="기록은 이 기기(브라우저)에만 저장됩니다.">

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
          {/* 기록 — 화면의 주인공 */}
          <section aria-labelledby="diary-list-title" className="min-w-0 lg:order-1">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 id="diary-list-title" className="text-heading text-foreground">기록</h2>
              <p className="text-label text-muted-foreground tabular-nums">
                {activeDate ? `${formatDiaryDate(activeDate)} · ` : ''}{listedRecords.length}건
                {activeDate ? (
                  <button type="button" onClick={() => setPickedDate(null)} className="ml-2 underline-offset-2 hover:text-foreground hover:underline">전체 보기</button>
                ) : null}
              </p>
            </div>
            <UndoStatus
              id="diary-undo"
              message={diaryUndo.pending?.label ?? null}
              onUndo={undoDeleteRecord}
              onPause={diaryUndo.controller.pause}
              onResume={diaryUndo.controller.resume}
              className="text-label text-muted-foreground"
              pendingClassName="mb-3"
              buttonClassName="text-label text-foreground hover:bg-muted"
            />

            {recentRecords.length ? (
              <>
                <Card className="mb-4" padded>
                  <DiaryActivityCalendar dates={recordDates} selected={activeDate} onSelect={setPickedDate} />
                </Card>
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                  {listedRecords.map((record) => (
                    <li key={record.id} className="px-4 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-label text-muted-foreground tabular-nums">{formatDiaryDate(record.workDate)} · {record.fieldRegion}</p>
                          <h3 className="mt-0.5 font-semibold text-foreground">{record.crop} · {record.workType}</h3>
                        </div>
                        <button
                          type="button"
                          onClick={(event) => deleteRecord(record.id, event)}
                          data-diary-delete={record.id}
                          className="relative grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-danger-soft hover:text-danger max-md:after:absolute max-md:after:-inset-1.5 max-md:after:content-['']"
                          aria-label="영농 일지 삭제"
                        >
                          <Trash2 className="size-4" strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-body text-subtle">{record.workContent}</p>
                      {[record.materials && `자재 ${record.materials}`, record.weatherNote && `날씨 ${record.weatherNote}`, record.photoMemo && `사진 ${record.photoMemo}`, record.memo]
                        .filter(Boolean).length ? (
                          <p className="mt-2 text-label text-muted-foreground">
                            {[record.materials && `자재 ${record.materials}`, record.weatherNote && `날씨 ${record.weatherNote}`, record.photoMemo && `사진 ${record.photoMemo}`, record.memo].filter(Boolean).join(' · ')}
                          </p>
                        ) : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <EmptyState title="아직 기록이 없습니다">‘새 기록’에 오늘 한 작업을 적어 저장하세요.</EmptyState>
            )}
          </section>

          {/* 새 기록 */}
          <form onSubmit={saveRecord} noValidate aria-labelledby="diary-form-title" className="min-w-0 lg:sticky lg:top-4 lg:order-2">
            <Card padded>
              <h2 id="diary-form-title" className="text-subheading text-foreground">새 기록</h2>
              <div className="mt-4 grid gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className={labelClass}>
                    <label htmlFor="diary-workDate">날짜</label>
                    <DatePicker id="diary-workDate" label="날짜" value={form.workDate} onChange={(value) => updateField('workDate', value)} invalid={invalid('workDate')} describedBy={invalid('workDate') ? 'diary-form-error' : undefined} className={cn('w-full min-w-0', invalid('workDate') && 'border-danger')} />
                  </div>
                  <label className={labelClass}>
                    작업 종류
                    <select id="diary-workType" value={form.workType} onChange={(event) => updateField('workType', event.target.value)} className={fieldClass('workType')} {...errorProps('workType')}>
                      {WORK_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className={labelClass}>
                    작물
                    <input id="diary-crop" type="text" value={form.crop} onChange={(event) => updateField('crop', event.target.value)} placeholder="벼, 고추" list="diary-crop-options" className={fieldClass('crop')} {...errorProps('crop')} aria-required="true" />
                  </label>
                  <label className={labelClass}>
                    필지·지역
                    <input id="diary-fieldRegion" type="text" value={form.fieldRegion} onChange={(event) => updateField('fieldRegion', event.target.value)} placeholder="동쪽 논" list="diary-field-options" className={fieldClass('fieldRegion')} {...errorProps('fieldRegion')} aria-required="true" />
                  </label>
                </div>
                <label className={labelClass}>
                  작업 내용
                  <textarea id="diary-workContent" value={form.workContent} onChange={(event) => updateField('workContent', event.target.value)} placeholder="오늘 한 작업" rows={3} className={cn(fieldClass('workContent'), 'h-auto resize-y py-2')} {...errorProps('workContent')} aria-required="true" />
                </label>
                <label className={labelClass}>
                  <span>사용 자재{optional}</span>
                  <input type="text" value={form.materials} onChange={(event) => updateField('materials', event.target.value)} placeholder="퇴비 20kg" className={inputClass} />
                </label>
                <label className={labelClass}>
                  <span>메모{optional}</span>
                  <input type="text" value={form.memo} onChange={(event) => updateField('memo', event.target.value)} placeholder="다음에 확인할 것" className={inputClass} />
                </label>
              </div>

              <datalist id="diary-crop-options">{cropOptions.map((c) => <option key={c} value={c} />)}</datalist>
              <datalist id="diary-field-options">{fieldOptions.map((f) => <option key={f} value={f} />)}</datalist>
              {/* 알림(role=alert) 대신 첫 빈 칸으로 초점 + 칸마다 이 문구를 이어 읽힌다(두 번 읽히지 않게) */}
              {formError ? <p id="diary-form-error" className="mt-3 text-label text-danger">{formError}</p> : null}
              {storageWarning ? <p className="mt-3 text-label text-muted-foreground" role="status">{storageWarning}</p> : null}
              {saveMessage ? <p className="mt-3 text-label text-subtle" role="status" aria-live="polite">{saveMessage}</p> : null}

              <div className="mt-4 flex justify-end gap-2">
                <Action type="button" variant="ghost" onClick={resetForm}>지우기</Action>
                <Action type="submit" variant="primary">저장</Action>
              </div>

              {/* 이 시기 작업 — 농사로 농작업 일정에서 골라 작업 내용에 넣는다 */}
              <details className="group mt-5 border-t border-border pt-4">
                <summary className="flex cursor-pointer list-none items-center gap-[0.5ch] text-label font-medium text-foreground max-md:min-h-11 [&::-webkit-details-marker]:hidden">
                  이 시기 작업 불러오기
                  <ChevronDown className="size-4 text-muted-foreground transition-[rotate] duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
                </summary>
                <div className="mt-3 grid gap-3">
                  <div className="grid grid-cols-2 gap-3 [&_select]:min-w-0">
                    <label className={labelClass}>
                      작목 분야
                      <select value={selectedFarmWorkGroup} onChange={(event) => setSelectedFarmWorkGroup(event.target.value)} className={inputClass} disabled={isLoadingGroups || !farmWorkGroups.length}>
                        {farmWorkGroups.length
                          ? farmWorkGroups.map((group) => <option key={group.name} value={group.name}>{group.name}</option>)
                          : <option value="">{isLoadingGroups ? '불러오는 중' : '없음'}</option>}
                      </select>
                    </label>
                    <label className={labelClass}>
                      재배 일정
                      <select value={selectedFarmWorkSchedule} onChange={(event) => setSelectedFarmWorkSchedule(event.target.value)} className={inputClass} disabled={isLoadingSchedules || !farmWorkSchedules.length}>
                        {farmWorkSchedules.length
                          ? farmWorkSchedules.map((schedule) => <option key={schedule.title} value={schedule.title}>{schedule.title}</option>)
                          : <option value="">분야를 고르세요</option>}
                      </select>
                    </label>
                  </div>
                  {farmWorkError ? <p className="text-label text-muted-foreground" role="status">{farmWorkError}</p> : null}
                  {farmWorkMessage ? <p className="text-label text-muted-foreground">{farmWorkMessage}</p> : null}
                  {isLoadingFarmWorkTasks ? (
                    <p className="text-label text-muted-foreground" role="status">불러오는 중…</p>
                  ) : visibleFarmWorkTasks.length ? (
                    <ul className="min-w-0 divide-y divide-border rounded-lg border border-border">
                      {!currentFarmWorkTasks.length ? <li className="px-3 py-2 text-label text-muted-foreground">이 시기와 겹치는 작업이 없어 가까운 작업입니다.</li> : null}
                      {visibleFarmWorkTasks.map((task) => (
                        <li key={`${task.workName}-${task.period}`} className="flex items-center justify-between gap-2 px-3 py-2">
                          <span className="min-w-0 flex-1">
                            <span className="block text-label text-muted-foreground">{task.period}</span>
                            <span className="block break-words text-body text-foreground">{task.workName}</span>
                          </span>
                          <Action type="button" variant="secondary" onClick={() => applySuggestedTask(task)}>넣기</Action>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-label text-muted-foreground">표시할 작업이 없습니다.</p>
                  )}
                </div>
              </details>
            </Card>
          </form>
        </div>

        <SourceNote>농작업 일정: 농촌진흥청 농사로</SourceNote>
    </PageFrame>
  )
}
