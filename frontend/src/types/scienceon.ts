export type ScienceOnMaterialType = 'article' | 'report'
export type ScienceOnDocumentType =
  | 'domestic_article'
  | 'international_article'
  | 'conference_paper'
  | 'thesis'
  | 'national_rd_report'
  | 'analysis_report'
  | 'other'
export type ScienceOnSearchField = 'all' | 'title' | 'author' | 'abstract' | 'keyword' | 'publisher' | 'doi' | 'issn'
export type ScienceOnSort = 'relevance' | 'latest' | 'title' | 'journal' | 'author'

export type ScienceOnSearchItem = {
  material_type: ScienceOnMaterialType
  document_type: ScienceOnDocumentType
  title: string
  authors: string
  journal: string
  publisher: string
  published_year: string
  published_date: string
  pages: string
  doi: string
  keywords: string
  abstract: string
  source_url: string
  source_open_url: string
  fulltext_url: string
  fulltext_open_url: string
  detail_url: string
}

export type ScienceOnLinkedDocument = {
  title: string
  authors: string
  journal: string
  published_year: string
  volume: string
  issue: string
  pages: string
  doi: string
  source_url: string
  source_open_url: string
  fulltext_url: string
  fulltext_open_url: string
}

export type ScienceOnLinkedDocumentCollection = {
  total_count: number
  truncated: boolean
  items: ScienceOnLinkedDocument[]
}

export type ScienceOnDetail = {
  status: 'ok'
  material_type: ScienceOnMaterialType
  document_type: ScienceOnDocumentType
  title: string
  authors: string
  affiliation: string
  journal: string
  publisher: string
  issn: string
  isbn: string
  volume: string
  issue: string
  pages: string
  published_year: string
  published_date: string
  doi: string
  keywords: string
  abstract: string
  source_url: string
  source_open_url: string
  fulltext_url: string
  fulltext_open_url: string
  related_documents: ScienceOnLinkedDocumentCollection
  citing_documents: ScienceOnLinkedDocumentCollection
  reference_documents: ScienceOnLinkedDocumentCollection
}

export type ScienceOnSearchStatus = 'ok' | 'error'

export type ScienceOnFacetItem = {
  value: string
  count: number
}

export type ScienceOnFacets = {
  scope: 'page'
  document_types: ScienceOnFacetItem[]
  published_years: ScienceOnFacetItem[]
  sources: ScienceOnFacetItem[]
}

export type ScienceOnSearchResponse = {
  status: ScienceOnSearchStatus
  material_type: ScienceOnMaterialType
  query: string
  page: number
  limit: number
  total_count: number
  items: ScienceOnSearchItem[]
  facets: ScienceOnFacets
  message?: string
  retry_after_seconds?: number
}

export type ScienceOnSearchParams = {
  q: string
  material_type?: ScienceOnMaterialType
  field?: ScienceOnSearchField
  year_from?: number | string | null
  year_to?: number | string | null
  sort?: ScienceOnSort
  page?: number
  limit?: number
}
