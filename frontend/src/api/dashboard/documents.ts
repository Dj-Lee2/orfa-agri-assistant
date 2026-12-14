import { apiFetch } from './core'

type DocumentsResponse = {
  documents?: Array<{
    id: string
    filename: string
    title: string
    total_pages: number
    ingested_at: string
    // organic = 유기농업 매뉴얼, general = 일반 재배기술 자료(관행 농법 포함)
    kind?: 'organic' | 'general'
    metadata?: { document_type?: 'markdown' | 'pdf'; publish_url?: string } | null
  }>
}

export async function fetchDocuments(): Promise<DocumentsResponse> {
  return apiFetch<DocumentsResponse>('/api/documents', { documents: [] })
}
