import type { Request } from 'express'
import type { Role } from '@hanedan/shared'

export interface AuthContext {
  userId: string
  sessionId: string
  role: Role
  email: string
}

export interface AppRequest extends Request {
  auth?: AuthContext
  requestId?: string
}

export interface ClientInfo {
  ip: string | null
  userAgent: string | null
}

export function clientInfo(req: Request): ClientInfo {
  return {
    ip: (req.ip ?? null)?.slice(0, 64) ?? null,
    userAgent: (req.headers['user-agent'] ?? null)?.slice(0, 300) ?? null,
  }
}
