import { apiFetch } from './core'

export type FarmWorkGroup = {
  name: string
}

export type FarmWorkSchedule = {
  title: string
}

export type FarmWorkTask = {
  workName: string
  crop?: string
  schedule?: string
  category?: string
  period: string
  beginLabel: string
  endLabel: string
  videoUrl?: string
  isCurrent: boolean
}

export type FarmWorkResponse<T> = {
  status?: 'ok' | 'error'
  message?: string
  group?: string
  schedule?: string
  referenceDate?: string
  currentPeriod?: string
  items?: T[]
  tasks?: FarmWorkTask[]
}

export async function fetchFarmWorkGroups(): Promise<FarmWorkResponse<FarmWorkGroup>> {
  return apiFetch<FarmWorkResponse<FarmWorkGroup>>('/api/farm-work/groups', { items: [] })
}

export async function fetchFarmWorkSchedules(group: string): Promise<FarmWorkResponse<FarmWorkSchedule>> {
  return apiFetch<FarmWorkResponse<FarmWorkSchedule>>(`/api/farm-work/schedules?group=${encodeURIComponent(group)}`, { items: [] })
}

export async function fetchFarmWorkRecommendations(params: {
  group: string
  schedule: string
  date: string
}): Promise<FarmWorkResponse<FarmWorkTask>> {
  const sp = new URLSearchParams({
    group: params.group,
    schedule: params.schedule,
    date: params.date,
  })
  return apiFetch<FarmWorkResponse<FarmWorkTask>>(`/api/farm-work/recommendations?${sp}`, { tasks: [] })
}

