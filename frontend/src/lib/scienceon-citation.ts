import type { ScienceOnDetail } from '@/types/scienceon'

function oneLine(value: string) {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function splitValues(value: string) {
  return oneLine(value).split(/\s*[;|]\s*/).map((part) => part.trim()).filter(Boolean)
}

function splitPages(value: string) {
  const pages = oneLine(value)
  const matched = pages.match(/^(.+?)\s*[-–—]\s*(.+)$/)
  return matched ? [matched[1].trim(), matched[2].trim()] : [pages, '']
}

function normalizedDoi(value: string) {
  return oneLine(value).replace(/^(?:doi\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, '')
}

function risLine(tag: string, value: string) {
  const clean = oneLine(value)
  return clean ? `${tag}  - ${clean}\r\n` : ''
}

export function scienceOnRis(detail: ScienceOnDetail) {
  const authors = splitValues(detail.authors)
  const keywords = splitValues(detail.keywords.replace(/,/g, ';'))
  const [startPage, endPage] = splitPages(detail.pages)
  const url = detail.fulltext_url || detail.source_url
  const lines = [
    risLine('TY', detail.material_type === 'report' ? 'RPRT' : 'JOUR'),
    risLine('TI', detail.title),
    ...authors.map((author) => risLine('AU', author)),
    risLine('PY', detail.published_year || detail.published_date),
    risLine('DA', detail.published_date),
    risLine('JO', detail.journal),
    risLine('PB', detail.publisher),
    risLine('SN', detail.issn || detail.isbn),
    risLine('VL', detail.volume),
    risLine('IS', detail.issue),
    risLine('SP', startPage),
    risLine('EP', endPage),
    risLine('DO', normalizedDoi(detail.doi)),
    ...keywords.map((keyword) => risLine('KW', keyword)),
    risLine('AB', detail.abstract),
    risLine('UR', url),
    'ER  - \r\n',
  ]
  return lines.join('')
}

function bibValue(value: string) {
  return oneLine(value)
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
}

function bibKey(detail: ScienceOnDetail) {
  const seed = normalizedDoi(detail.doi) || detail.title
  const ascii = seed.toLocaleLowerCase('en-US').replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'record'
  const year = detail.published_year.replace(/[^0-9]/g, '').slice(0, 4)
  return `scienceon${year}${ascii}`
}

export function scienceOnBibTeX(detail: ScienceOnDetail) {
  const type = detail.material_type === 'report' ? 'techreport' : 'article'
  const authors = splitValues(detail.authors).join(' and ')
  const url = detail.fulltext_url || detail.source_url
  const fields: Array<[string, string]> = [
    ['author', authors],
    ['title', detail.title],
    ...(type === 'article' ? [['journal', detail.journal] as [string, string]] : []),
    ...(type === 'techreport'
      ? [['institution', detail.publisher || detail.affiliation] as [string, string]]
      : [['publisher', detail.publisher] as [string, string]]),
    ['year', detail.published_year],
    ['volume', detail.volume],
    ['number', detail.issue],
    ['pages', detail.pages],
    ['doi', normalizedDoi(detail.doi)],
    ['issn', detail.issn],
    ['isbn', detail.isbn],
    ['keywords', splitValues(detail.keywords.replace(/,/g, ';')).join(', ')],
    ['abstract', detail.abstract],
    ['url', url],
  ]
  const rendered = fields
    .filter(([, value]) => oneLine(value))
    .map(([name, value]) => `  ${name} = {${bibValue(value)}}`)
    .join(',\n')
  return `@${type}{${bibKey(detail)},\n${rendered}\n}\n`
}

export function scienceOnPlainCitation(detail: ScienceOnDetail) {
  const authors = splitValues(detail.authors).join(', ')
  const lead = [authors, detail.published_year ? `(${oneLine(detail.published_year)}).` : '']
    .filter(Boolean)
    .join(' ')
  const publication = [
    detail.journal,
    detail.volume && detail.issue ? `${detail.volume}(${detail.issue})` : detail.volume || detail.issue,
    detail.pages,
  ].filter(Boolean).map(oneLine).join(', ')
  const doi = normalizedDoi(detail.doi)
  return [
    lead,
    `${oneLine(detail.title)}.`,
    publication ? `${publication}.` : '',
    doi ? `https://doi.org/${doi}` : oneLine(detail.source_url),
  ].filter(Boolean).join(' ')
}

export function scienceOnExportFilename(detail: ScienceOnDetail, extension: 'ris' | 'bib') {
  const base = [...detail.title.normalize('NFKC')]
    .map((character) => {
      const code = character.charCodeAt(0)
      return code <= 31 || code === 127 ? ' ' : character
    })
    .join('')
    .replace(/[<>:"/\\|?*{}]+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    .replace(/[\s._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '') || 'scienceon-record'
  return `${base}.${extension}`
}
