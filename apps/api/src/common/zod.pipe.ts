import { type PipeTransform } from '@nestjs/common'
import { fieldErrors } from '@hanedan/shared'
import type { ZodType } from 'zod'
import { Errors } from './app-exception.js'

/** Gövde/sorgu verisini paylaşılan Zod şemasıyla doğrular. */
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value ?? {})
    if (!result.success) {
      const fields = fieldErrors(result.error)
      const first = Object.values(fields)[0] ?? 'Gönderilen bilgiler geçersiz.'
      throw Errors.badRequest('VALIDATION', first, fields)
    }
    return result.data
  }
}
