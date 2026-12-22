import type {
  AvailablePage,
  AvailablePageInput,
  AvailablePlugin,
  AvailableSort,
  FacetCount
} from '../../../shared/plugins'

/**
 * Filtro, orden y páginas de Explorar. El catálogo trae miles de entradas: se filtra y se ordena
 * aquí y al renderer solo llega la página que pinta. Funciones puras.
 */

export type AvailableFilter = Pick<
  AvailablePageInput,
  'query' | 'marketplace' | 'category' | 'reviewedOnly' | 'sort'
>

/** Nombre con el que se ve y se ordena. */
export function shownName(plugin: AvailablePlugin): string {
  return plugin.displayName ?? plugin.name
}

function matches(plugin: AvailablePlugin, text: string): boolean {
  const fields = [
    plugin.name,
    plugin.displayName,
    plugin.description,
    plugin.author,
    plugin.category
  ]
  return fields.some((f) => f?.toLocaleLowerCase().includes(text) ?? false)
}

function byName(a: AvailablePlugin, b: AvailablePlugin): number {
  return (
    shownName(a).localeCompare(shownName(b), undefined, { sensitivity: 'base' }) ||
    a.marketplace.localeCompare(b.marketplace)
  )
}

const REVIEW_RANK = { anthropic: 2, partner: 1 } as const

function comparator(sort: AvailableSort): (a: AvailablePlugin, b: AvailablePlugin) => number {
  switch (sort) {
    case 'name':
      return byName
    case 'recent':
      // Sin fecha, al final; el texto ISO se compara tal cual.
      return (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || byName(a, b)
    default:
      // Sin número, después; entre ellos, los revisados primero.
      return (a, b) =>
        (b.installCount ?? -1) - (a.installCount ?? -1) ||
        (b.reviewed ? REVIEW_RANK[b.reviewed] : 0) - (a.reviewed ? REVIEW_RANK[a.reviewed] : 0) ||
        byName(a, b)
  }
}

/** Los que pasan el filtro, en el orden pedido. No cambia la lista de entrada. */
export function filterAvailable(
  list: readonly AvailablePlugin[],
  { query, marketplace, category, reviewedOnly, sort }: AvailableFilter
): AvailablePlugin[] {
  const text = query?.trim().toLocaleLowerCase() ?? ''
  const out = list.filter((p) => {
    if (marketplace && p.marketplace !== marketplace) return false
    if (category && p.category !== category) return false
    if (reviewedOnly && !p.reviewed) return false
    return !text || matches(p, text)
  })
  return out.sort(comparator(sort))
}

/** Cuántos hay de cada valor, de más a menos. */
export function facetCounts(
  list: readonly AvailablePlugin[],
  key: (p: AvailablePlugin) => string | undefined
): FacetCount[] {
  const counts = new Map<string, number>()
  for (const p of list) {
    const value = key(p)
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

export type CatalogFacets = Pick<AvailablePage, 'marketplaces' | 'categories' | 'dated' | 'counted'>

/**
 * Recuerda el último filtrado de cada catálogo: «cargar más» pide la página siguiente con el
 * mismo filtro y no hace falta volver a ordenar miles de entradas.
 */
export class AvailableQueryCache {
  private list: readonly AvailablePlugin[] | null = null
  private key = ''
  private result: AvailablePlugin[] = []
  private facets: CatalogFacets | null = null

  filtered(list: readonly AvailablePlugin[], filter: AvailableFilter): AvailablePlugin[] {
    const key = JSON.stringify([
      filter.query?.trim().toLocaleLowerCase() ?? '',
      filter.marketplace ?? '',
      filter.category ?? '',
      filter.reviewedOnly === true,
      filter.sort
    ])
    if (list !== this.list) {
      this.list = list
      this.facets = null
      this.key = ''
    }
    if (key !== this.key) {
      this.key = key
      this.result = filterAvailable(list, filter)
    }
    return this.result
  }

  facetsOf(list: readonly AvailablePlugin[]): CatalogFacets {
    if (list !== this.list) {
      this.list = list
      this.key = ''
      this.facets = null
    }
    this.facets ??= {
      marketplaces: facetCounts(list, (p) => p.marketplace),
      categories: facetCounts(list, (p) => p.category),
      dated: list.filter((p) => p.updatedAt).length,
      counted: list.filter((p) => p.installCount !== undefined).length
    }
    return this.facets
  }
}
