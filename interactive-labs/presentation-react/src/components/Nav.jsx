import { useEffect, useRef } from 'react'
import anime from 'animejs'
import styles from './Nav.module.css'

const slideLabels = [
  'Intro',
  'Partial Failures',
  'Unreliable Networks',
  'Unreliable Clocks',
  'Process Pauses',
  'Quorum',
  'Lints Summary',
]

export default function Nav({ current, total, onGoTo, onNext, onPrev }) {
  const progressRef = useRef(null)

  useEffect(() => {
    if (progressRef.current) {
      anime({
        targets: progressRef.current,
        width: `${((current + 1) / total) * 100}%`,
        duration: 400,
        easing: 'easeOutCubic',
      })
    }
  }, [current, total])

  return (
    <nav className={styles.nav}>
      <div className={styles.left}>
        <span className={styles.logo}>DDIA</span>
        <span className={styles.chapter}>Cap. 8</span>
      </div>

      <div className={styles.center}>
        {slideLabels.map((label, i) => (
          <button
            key={i}
            className={`${styles.dot} ${i === current ? styles.active : ''} ${i < current ? styles.done : ''}`}
            onClick={() => onGoTo(i)}
            title={label}
          >
            <span className={styles.dotInner} />
            <span className={styles.dotLabel}>{label}</span>
          </button>
        ))}
      </div>

      <div className={styles.right}>
        <button className={styles.arrowBtn} onClick={onPrev} disabled={current === 0}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M10 12L6 8L10 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </button>
        <span className={styles.counter}>{current + 1}/{total}</span>
        <button className={styles.arrowBtn} onClick={onNext} disabled={current === total - 1}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M6 4L10 8L6 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </button>
      </div>

      <div className={styles.progressTrack}>
        <div ref={progressRef} className={styles.progressBar} />
      </div>
    </nav>
  )
}
