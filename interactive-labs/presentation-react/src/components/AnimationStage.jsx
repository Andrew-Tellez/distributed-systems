import { useState } from 'react'
import styles from './AnimationStage.module.css'

export default function AnimationStage({ children, onPlay, height = 380 }) {
  const [playing, setPlaying] = useState(false)

  const handlePlay = () => {
    setPlaying(true)
    onPlay?.(() => setPlaying(false))
  }

  return (
    <div className={styles.stage}>
      <div className={styles.canvas} style={{ height }}>
        {children}
      </div>
      <button
        className={`${styles.playBtn} ${playing ? styles.playing : ''}`}
        onClick={handlePlay}
      >
        {playing ? (
          <>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="2"/>
              <path d="M5 5h1.5v4H5zM7.5 5H9v4H7.5z" fill="currentColor"/>
            </svg>
            Reproduciendo...
          </>
        ) : (
          <>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M4 2.5L12 7L4 11.5V2.5Z" fill="currentColor"/>
            </svg>
            Reproducir Animación
          </>
        )}
      </button>
    </div>
  )
}
