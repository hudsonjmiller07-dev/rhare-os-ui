// elk.bundled detects a standalone worker by the absence of document and
// takes over its message port. beautiful-mermaid also assigns to self
// during setup, which is read-only on a real WorkerGlobalScope. Select
// ELK's synchronous adapter just for layout in this dedicated worker.
export function withLayoutAdapter<T>(layout: () => T): T {
  const scope = globalThis as { document?: unknown; self?: unknown }
  if (typeof scope.document !== 'undefined') return layout()
  const descriptor = Object.getOwnPropertyDescriptor(scope, 'self')
  const timeout = globalThis.setTimeout
  try {
    Object.defineProperty(scope, 'self', { configurable: true, writable: true, value: globalThis })
    Object.defineProperty(scope, 'document', { configurable: true, value: {} })
    return layout()
  } finally {
    delete scope.document
    if (descriptor) Object.defineProperty(scope, 'self', descriptor)
    else delete scope.self
    globalThis.setTimeout = timeout
  }
}
