import { useEffect, useState } from 'react'

/** Matches the Tailwind md breakpoint, below which the sidebar is a drawer. */
const NARROW = '(max-width: 767px)'

export function useIsMobile(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)

  useEffect(() => {
    const query = window.matchMedia(NARROW)
    const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches)
    query.addEventListener('change', onChange)
    setNarrow(query.matches)
    return () => query.removeEventListener('change', onChange)
  }, [])

  return narrow
}
