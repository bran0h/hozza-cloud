/**
 * `#supabase/server` is an alias only the Nitro server defines, so it does not resolve
 * in the unit-test environment. Tests that import server code point it here and
 * replace it with `vi.mock('#supabase/server', ...)`; reaching these means a test
 * forgot to.
 */
const unmocked = (name: string) => () => {
  throw new Error(`${name} was called without vi.mock('#supabase/server')`)
}

export const serverSupabaseUser = unmocked('serverSupabaseUser')
export const serverSupabaseClient = unmocked('serverSupabaseClient')
export const serverSupabaseServiceRole = unmocked('serverSupabaseServiceRole')
