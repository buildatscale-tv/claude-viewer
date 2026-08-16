// A key/value store over IndexedDB, used only to cache the conversations index
// so a reload does not read 116 MB again. The cache key carries the file size
// and modification time, so a newer export rebuilds itself.

const DB_NAME = 'claude-export-viewer'
const STORE = 'cache'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return dbPromise
}

export async function cacheGet<T>(key: string): Promise<T | undefined> {
  try {
    const db = await openDb()
    return await new Promise<T | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result as T | undefined)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return undefined
  }
}

export async function cacheSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).put(value, key)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
  } catch {
    // A full or blocked store only costs a rebuild, so it is not worth surfacing.
  }
}

/**
 * Namespace for the Claude Code source. The export index keys start with
 * `index:`, so keeping this source under its own prefix means a key from one
 * archive can never answer for the other.
 */
export const CODE_CACHE_PREFIX = 'cc:'

export const codeCacheKey = (name: string) => `${CODE_CACHE_PREFIX}${name}`

/** Drops every cached index. Used by the rebuild control in the sidebar. */
export async function cacheClear(): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).clear()
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
  } catch {
    // Nothing to clear.
  }
}
