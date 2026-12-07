// FETCH EVERY ROW, A PAGE AT A TIME.
//
// This project's PostgREST caps a response at 1,000 rows (max_rows, read from
// the Supabase settings 7 Dec 2026). A select that asks for more gets the
// first 1,000 and NO ERROR, so a count built on it is silently short. Found
// on employer Insights: Goldenkeys has 1,572 view rows, and its 12-month and
// All time Views would have read 1,000.
//
// The caller builds one page; this asks for pages until one comes back short.
// The query MUST have a stable order (a unique tiebreaker such as id), or rows
// can move between pages and be skipped or counted twice.
//
// PAGE_SIZE must not exceed the server's max_rows. If it did, every page would
// come back "short" at the server's cap and this would stop after the first,
// truncating exactly as before — so it is fixed at the cap, not tunable.
//
// It refuses to truncate quietly: past MAX_PAGES it returns an error, which
// the Insights page shows as "Your numbers didn't load" rather than a wrong
// number.

export const PAGE_SIZE = 1000
export const MAX_PAGES = 200

export interface PageResult<T> {
  data: T[] | null
  error: unknown
}

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[]; error: unknown | null }> {
  const out: T[] = []
  for (let i = 0; i < MAX_PAGES; i++) {
    const from = i * PAGE_SIZE
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) return { data: out, error }
    const rows = data || []
    out.push(...rows)
    if (rows.length < PAGE_SIZE) return { data: out, error: null }
  }
  return { data: out, error: new Error(`more than ${MAX_PAGES * PAGE_SIZE} rows`) }
}
