// A tiny in-memory stand-in for the Supabase query builder.
//
// It implements only what the partnership modules use — select/insert/update/
// delete with eq/ilike/in/is/gte/lte, order, limit, single, maybeSingle — so
// the database-backed helpers can be tested without a database.

export type FakeRow = Record<string, unknown>

export interface FakeDb {
  tables: Record<string, FakeRow[]>
  from(table: string): any
}

type Filter = [op: string, column: string, value: unknown]

/** Numbers compare as numbers, everything else (dates) compares as text. */
function compare(a: unknown, b: unknown): number {
  const na = typeof a === 'number' ? a : Number.NaN
  const nb = typeof b === 'number' ? b : Number.NaN
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
  const sa = String(a)
  const sb = String(b)
  return sa < sb ? -1 : sa > sb ? 1 : 0
}

function matches(row: FakeRow, filters: Filter[]): boolean {
  for (const [op, column, value] of filters) {
    const actual = row[column]
    if (op === 'eq' && actual !== value) return false
    if (op === 'neq' && actual === value) return false
    // A column that was never set is NULL in Postgres, so `is null` matches it.
    if (op === 'is' && !(actual === value || (value === null && actual == null))) return false
    if (op === 'ilike') {
      const wanted = String(value).toLowerCase()
      if (String(actual ?? '').toLowerCase() !== wanted) return false
    }
    if (op === 'in' && !(value as unknown[]).includes(actual)) return false
    if (op === 'gte' && compare(actual, value) < 0) return false
    if (op === 'lte' && compare(actual, value) > 0) return false
  }
  return true
}

export function createFakeDb(seed: Record<string, object[]> = {}): FakeDb {
  const tables: Record<string, FakeRow[]> = {}
  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = rows.map(row => ({ ...row })) as FakeRow[]
  }
  let nextId = 1

  const rowsOf = (table: string): FakeRow[] => {
    if (!tables[table]) tables[table] = []
    return tables[table]
  }

  function query(table: string) {
    const filters: Filter[] = []
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
    let payload: FakeRow | FakeRow[] | null = null
    let limit: number | null = null
    let single = false

    const builder: any = {
      select() {
        return builder
      },
      insert(values: FakeRow | FakeRow[]) {
        op = 'insert'
        payload = values
        return builder
      },
      update(values: FakeRow) {
        op = 'update'
        payload = values
        return builder
      },
      delete() {
        op = 'delete'
        return builder
      },
      eq(column: string, value: unknown) {
        filters.push(['eq', column, value])
        return builder
      },
      neq(column: string, value: unknown) {
        filters.push(['neq', column, value])
        return builder
      },
      ilike(column: string, value: unknown) {
        filters.push(['ilike', column, value])
        return builder
      },
      in(column: string, values: unknown[]) {
        filters.push(['in', column, values])
        return builder
      },
      is(column: string, value: unknown) {
        filters.push(['is', column, value])
        return builder
      },
      gte(column: string, value: unknown) {
        filters.push(['gte', column, value])
        return builder
      },
      lte(column: string, value: unknown) {
        filters.push(['lte', column, value])
        return builder
      },
      order() {
        return builder
      },
      limit(count: number) {
        limit = count
        return builder
      },
      single() {
        single = true
        return builder
      },
      maybeSingle() {
        single = true
        return builder
      },
      then(onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(onFulfilled, onRejected)
      },
    }

    function run(): { data: unknown; error: null } {
      const rows = rowsOf(table)

      if (op === 'insert') {
        const incoming = Array.isArray(payload) ? payload : [payload as FakeRow]
        const inserted = incoming.map(row => ({
          id: row.id ?? `id-${nextId++}`,
          created_at: row.created_at ?? new Date().toISOString(),
          updated_at: row.updated_at ?? new Date().toISOString(),
          ...row,
        }))
        rows.push(...inserted)
        return { data: single ? (inserted[0] ?? null) : inserted, error: null }
      }

      const selected = rows.filter(row => matches(row, filters))

      if (op === 'delete') {
        const kept = rows.filter(row => !matches(row, filters))
        tables[table] = kept
        return { data: null, error: null }
      }

      if (op === 'update') {
        const changes = payload as FakeRow
        const updated = selected.map(row => {
          Object.assign(row, changes)
          return row
        })
        return { data: single ? (updated[0] ?? null) : updated, error: null }
      }

      const limited = limit ? selected.slice(0, limit) : selected
      return { data: single ? (limited[0] ?? null) : limited, error: null }
    }

    return builder
  }

  return { tables, from: query }
}
