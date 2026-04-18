import { useRef, useEffect } from 'react'
import anime from 'animejs'
import styles from './SlideShell.module.css'

export default function SlideShell({ isActive, direction, children }) {
  const ref = useRef(null)

  useEffect(() => {
    if (!ref.current) return

    if (isActive) {
      anime({
        targets: ref.current,
        opacity: [0, 1],
        translateX: [80 * direction, 0],
        translateY: [10, 0],
        duration: 500,
        easing: 'easeOutCubic',
      })
    } else {
      anime({
        targets: ref.current,
        opacity: 0,
        duration: 200,
        easing: 'easeInQuad',
      })
    }
  }, [isActive, direction])

  return (
    <div
      ref={ref}
      className={`${styles.slide} ${isActive ? styles.active : ''}`}
      style={{ opacity: 0 }}
    >
      <div className={styles.inner}>
        {children}
      </div>
    </div>
  )
}
