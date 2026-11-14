import { describe, expect, it } from 'vitest'
import { buildCandidatesQuery, parseCandidates, parseEntities } from './candidates'
import { REGIONS } from './config'

describe('candidates', () => {
  it('builds the query for a region', () => {
    const region = REGIONS.find((r) => r.id === 'winterthur')!
    const q = buildCandidatesQuery(region)
    expect(q).toContain('wdt:P9149')
    expect(q).toContain('FILTER NOT EXISTS { ?m wdt:P1259 ?x }')
    expect(q).toContain('Q685592')
    expect(q).toContain('8.66')
    expect(q).toContain('ORDER BY RAND()')
    expect(q).toContain(`LIMIT ${region.limit}`)
  })
  it('parses bindings into candidates and skips non-point values', () => {
    const json = {
      results: {
        bindings: [
          { m: { value: 'https://commons.wikimedia.org/entity/M19413018' }, c: { value: 'POINT(8.763100 47.504700)' } },
          { m: { value: 'https://commons.wikimedia.org/entity/M5' }, c: { value: 'POLYGON((1 2,3 4,5 6,1 2))' } },
        ],
      },
    }
    expect(parseCandidates(json)).toEqual([{ pageId: 19413018, subject: { lon: 8.7631, lat: 47.5047 } }])
    expect(parseCandidates({ results: { bindings: [] } })).toEqual([])
  })
  it('keeps Commons entities with P9149 inside the box and without P1259', () => {
    const point = (longitude: number, latitude: number) => [{ mainsnak: { datavalue: { value: { longitude, latitude } } } }]
    const json = {
      entities: {
        M1: { statements: { P9149: point(8.5, 47.3) } },
        M2: { statements: { P9149: point(-4.04, 52.5) } },
        M3: { statements: { P9149: point(8.5, 47.3), P1259: point(8.5, 47.3) } },
        M4: { statements: {} },
      },
    }
    expect(parseEntities(json, REGIONS[0])).toEqual([{ pageId: 1, subject: { lon: 8.5, lat: 47.3 } }])
  })
})
