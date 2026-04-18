import { useState, useCallback, useEffect } from 'react'

export function useSlides(totalSlides) {
  const [current, setCurrent] = useState(0)
  const [direction, setDirection] = useState(0)

  const goTo = useCallback((index) => {
    if (index < 0 || index >= totalSlides) return
    setDirection(index > current ? 1 : -1)
    setCurrent(index)
  }, [current, totalSlides])

  const next = useCallback(() => goTo(current + 1), [goTo, current])
  const prev = useCallback(() => goTo(current - 1), [goTo, current])

  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); next() }
      if (e.key === 'ArrowLeft') { e.preventDefault(); prev() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [next, prev])

  return { current, direction, goTo, next, prev, total: totalSlides }
}
