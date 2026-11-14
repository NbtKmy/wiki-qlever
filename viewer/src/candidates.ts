import { EXCLUDED_COLLECTION, type Region } from './config'
import type { LonLat } from './geo'

export type Candidate = { pageId: number; subject: LonLat }

const ENDPOINT = 'https://qlever.dev/api/wikimedia-commons'

export function buildCandidatesQuery(region: Region): string {
  const { west, south, east, north } = region.bbox
  return `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?m ?c WHERE {
  ?m wdt:P9149 ?c .
  FILTER NOT EXISTS { ?m wdt:P1259 ?x }
  FILTER NOT EXISTS { ?m wdt:P195 <http://www.wikidata.org/entity/${EXCLUDED_COLLECTION}> }
  BIND(xsd:double(STRBEFORE(STRAFTER(STR(?c), "POINT("), " ")) AS ?lon)
  BIND(xsd:double(STRBEFORE(STRAFTER(STR(?c), " "), ")")) AS ?lat)
  FILTER(?lon >= ${west} && ?lon <= ${east} && ?lat >= ${south} && ?lat <= ${north})
} ORDER BY RAND() LIMIT ${region.limit}`
}

type Binding = { m?: { value: string }; c?: { value: string } }

export function parseCandidates(json: unknown): Candidate[] {
  const bindings = (json as { results?: { bindings?: Binding[] } }).results?.bindings ?? []
  const candidates: Candidate[] = []
  for (const b of bindings) {
    const id = b.m?.value.match(/\/M(\d+)$/)
    const point = b.c?.value.match(/^POINT\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$/)
    if (!id || !point) continue
    candidates.push({ pageId: Number(id[1]), subject: { lon: Number(point[1]), lat: Number(point[2]) } })
  }
  return candidates
}

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php'

type Statement = { mainsnak?: { datavalue?: { value?: { latitude?: number; longitude?: number } } } }
type Entity = { statements?: Record<string, Statement[]> }

// Same filter as the QLever query: has P9149, no P1259, subject inside the region box.
export function parseEntities(json: unknown, region: Region): Candidate[] {
  const entities = (json as { entities?: Record<string, Entity> }).entities ?? {}
  const { west, south, east, north } = region.bbox
  const candidates: Candidate[] = []
  for (const [id, entity] of Object.entries(entities)) {
    const statements = entity.statements ?? {}
    const value = statements.P9149?.[0]?.mainsnak?.datavalue?.value
    const pageId = id.match(/^M(\d+)$/)
    if (!pageId || !value || statements.P1259) continue
    const { longitude: lon, latitude: lat } = value
    if (lon === undefined || lat === undefined) continue
    if (lon < west || lon > east || lat < south || lat > north) continue
    candidates.push({ pageId: Number(pageId[1]), subject: { lon, lat } })
  }
  return candidates
}

async function commonsApi(params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
  const url = `${COMMONS_API}?${new URLSearchParams({ ...params, format: 'json', origin: '*' })}`
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

async function fetchCategoryCandidates(region: Region, category: string, signal?: AbortSignal) {
  const ids: string[] = []
  let cont: Record<string, string> = {}
  do {
    const json = (await commonsApi(
      { action: 'query', list: 'categorymembers', cmtitle: `Category:${category}`, cmtype: 'file', cmlimit: '500', ...cont },
      signal,
    )) as { query?: { categorymembers?: { pageid: number }[] }; continue?: Record<string, string> }
    for (const m of json.query?.categorymembers ?? []) ids.push(`M${m.pageid}`)
    cont = json.continue ?? {}
  } while (cont.cmcontinue && ids.length < region.limit)
  const candidates: Candidate[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const json = await commonsApi({ action: 'wbgetentities', props: 'claims', ids: ids.slice(i, i + 50).join('|') }, signal)
    candidates.push(...parseEntities(json, region))
  }
  return candidates
}

export async function fetchCandidates(region: Region, signal?: AbortSignal): Promise<Candidate[]> {
  if (region.category) return fetchCategoryCandidates(region, region.category, signal)
  const url = `${ENDPOINT}?${new URLSearchParams({ query: buildCandidatesQuery(region) })}`
  const response = await fetch(url, { headers: { Accept: 'application/sparql-results+json' }, signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return parseCandidates(await response.json())
}
