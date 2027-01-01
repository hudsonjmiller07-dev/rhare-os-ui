import { request } from './client'

export type DocumentMeta = { id: string; revision: number; updatedAt: number; name: string; size: number }
export type DocumentRecord = { document: DocumentMeta & { text: string }; currentRevision: number }

export function documentsAPI<T>(
  csrf: string,
  threadId: string,
  data: Record<string, unknown>,
  signal?: AbortSignal,
) {
  return request<T>('/api/documents', { ...data, threadId }, csrf, signal ?? AbortSignal.timeout(20000))
}

export function documentKey(threadId: string, id?: string, revision?: number) {
  return threadId + '.document.' + (id ? id + '.' + revision : 'new')
}
