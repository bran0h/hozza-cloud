import type { PostgrestError } from '@supabase/supabase-js'

/**
 * Turns Postgres constraint violations into messages a user can act on.
 * Without this every name collision surfaces as an opaque 500.
 */
export function mapDbError(error: PostgrestError): ReturnType<typeof createError> {
  // 23505 unique_violation
  if (error.code === '23505') {
    if (
      error.message.includes('folders_unique_name') ||
      error.message.includes('files_unique_name')
    ) {
      return createError({
        statusCode: 409,
        message: 'Something with that name already exists here',
      })
    }
    if (error.message.includes('folders_one_root')) {
      return createError({ statusCode: 409, message: 'You already have a root folder' })
    }
    return createError({ statusCode: 409, message: 'That already exists' })
  }
  // 23514 check_violation — raised by our own triggers too
  if (error.code === '23514' || error.message.includes('own descendant')) {
    return createError({ statusCode: 400, message: 'A folder cannot be moved into itself' })
  }
  // 42501 insufficient_privilege — an RLS policy or column grant said no
  if (error.code === '42501') {
    return createError({ statusCode: 403, message: 'Not allowed' })
  }
  return createError({ statusCode: 500, message: error.message })
}
