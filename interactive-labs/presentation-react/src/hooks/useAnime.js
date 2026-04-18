import { useRef, useCallback } from 'react'
import anime from 'animejs'

export function useAnime() {
  const animationsRef = useRef([])

  const animate = useCallback((params) => {
    const anim = anime(params)
    animationsRef.current.push(anim)
    return anim
  }, [])

  const timeline = useCallback((params) => {
    const tl = anime.timeline(params)
    animationsRef.current.push(tl)
    return tl
  }, [])

  const cleanup = useCallback(() => {
    animationsRef.current.forEach(a => a.pause())
    animationsRef.current = []
  }, [])

  const stagger = anime.stagger

  return { animate, timeline, cleanup, stagger }
}
