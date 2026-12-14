// 영농 일지 기록 — 영농 일지 화면과 필지 대시보드가 같은 저장소(이 기기 브라우저)를 함께 쓴다.
import { getUserId } from './user-id'

export type DiaryFormState = {
  workDate: string
  crop: string
  fieldRegion: string
  workType: string
  workContent: string
  materials: string
  weatherNote: string
  memo: string
  photoMemo: string
}

export type FarmDiaryRecord = DiaryFormState & {
  id: string
  createdAt: string
  updatedAt: string
}

export const STORAGE_PREFIX = 'orfa_farm_diary_records_v1'

export const WORK_TYPES = [
  '파종·정식',
  '관수',
  '비료·자재',
  '병해충 방제',
  '제초·관리',
  '수확·출하',
  '기타',
] as const

export function getDiaryStorageKey() {
  try {
    return `${STORAGE_PREFIX}:${getUserId()}`
  } catch {
    return null
  }
}

export function createRecordId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `diary-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(record: Record<string, unknown>, key: string) {
  const value = record[key]
  return typeof value === 'string' ? value : ''
}

export function parseRecords(raw: string | null): FarmDiaryRecord[] {
  if (!raw) return []

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []

    return parsed
      .map((item) => {
        if (!isPlainRecord(item)) return null

        const id = readString(item, 'id')
        const workDate = readString(item, 'workDate')
        const crop = readString(item, 'crop')
        const fieldRegion = readString(item, 'fieldRegion')
        const workType = readString(item, 'workType')
        const workContent = readString(item, 'workContent')
        const createdAt = readString(item, 'createdAt')
        const updatedAt = readString(item, 'updatedAt')

        if (!id || !workDate || !crop || !fieldRegion || !workType || !workContent || !createdAt || !updatedAt) {
          return null
        }

        return {
          id,
          workDate,
          crop,
          fieldRegion,
          workType,
          workContent,
          materials: readString(item, 'materials'),
          weatherNote: readString(item, 'weatherNote'),
          memo: readString(item, 'memo'),
          photoMemo: readString(item, 'photoMemo'),
          createdAt,
          updatedAt,
        }
      })
      .filter((record): record is FarmDiaryRecord => record !== null)
  } catch {
    return []
  }
}

/** 기록 하나를 저장소에 더한다(필지 대시보드 빠른 기록용) — 실패하면 false */
export function appendDiaryRecord(form: DiaryFormState): FarmDiaryRecord | null {
  const key = getDiaryStorageKey()
  if (!key) return null
  try {
    const now = new Date().toISOString()
    const record: FarmDiaryRecord = { ...form, id: createRecordId(), createdAt: now, updatedAt: now }
    const records = parseRecords(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify([record, ...records]))
    return record
  } catch {
    return null
  }
}

export function readDiaryRecords(): FarmDiaryRecord[] {
  const key = getDiaryStorageKey()
  if (!key) return []
  try {
    return parseRecords(localStorage.getItem(key))
  } catch {
    return []
  }
}
