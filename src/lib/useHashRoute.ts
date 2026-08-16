import { useCallback, useEffect, useMemo, useState } from 'react'
import { hashOf, normalizeHash, parseHash, type Route } from './view'

export type Navigate = (route: Route, replace?: boolean) => void

/**
 * The address of the open view lives in the location hash. A hash needs no
 * server rewrite, so a pasted link opens from any static folder, and the back
 * gesture on a phone walks the views instead of leaving the app.
 */
export function useHashRoute(): { route: Route; hash: string; navigate: Navigate } {
  const [hash, setHash] = useState(() => normalizeHash(window.location.hash))

  useEffect(() => {
    // A first visit has an empty hash and a hand typed one can be misspelled.
    // Rewriting to the one spelling keeps the address bar copyable. replaceState
    // fires no event, so this cannot loop.
    const read = () => {
      const canonical = normalizeHash(window.location.hash)
      if (window.location.hash !== canonical) {
        window.history.replaceState(null, '', canonical)
      }
      setHash(canonical)
    }

    read()
    // pushState fires neither event, so these only report a real traversal.
    window.addEventListener('hashchange', read)
    window.addEventListener('popstate', read)
    return () => {
      window.removeEventListener('hashchange', read)
      window.removeEventListener('popstate', read)
    }
  }, [])

  const navigate = useCallback<Navigate>((route, replace = false) => {
    const target = hashOf(route)
    if (target === normalizeHash(window.location.hash)) {
      setHash(target)
      return
    }
    if (replace) window.history.replaceState(null, '', target)
    else window.history.pushState(null, '', target)
    setHash(target)
  }, [])

  const route = useMemo(() => parseHash(hash), [hash])

  return { route, hash, navigate }
}
