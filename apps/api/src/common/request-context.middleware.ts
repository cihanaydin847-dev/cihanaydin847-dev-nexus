import { Logger } from '@nestjs/common'
import type { NextFunction, Response } from 'express'
import { randomUUID } from 'node:crypto'
import type { AppRequest } from './request.js'

const log = new Logger('HTTP')
const VALID_ID = /^[A-Za-z0-9-]{8,64}$/

/** Her isteğe bir istek kimliği verir ve tamamlanınca tek satır kayıt yazar. */
export function requestContext(req: AppRequest, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id']
  req.requestId = typeof incoming === 'string' && VALID_ID.test(incoming) ? incoming : randomUUID()
  res.setHeader('X-Request-Id', req.requestId)
  const started = process.hrtime.bigint()
  res.on('finish', () => {
    if (req.originalUrl === '/health') return
    const ms = Number(process.hrtime.bigint() - started) / 1e6
    const line = `${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(1)}ms req=${req.requestId}${req.auth ? ` user=${req.auth.userId}` : ''}`
    if (res.statusCode >= 500) log.error(line)
    else if (res.statusCode >= 400 && process.env.NODE_ENV !== 'test') log.warn(line)
    else if (process.env.NODE_ENV !== 'test') log.log(line)
  })
  next()
}
