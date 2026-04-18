import { useEffect, useRef } from 'react'
import anime from 'animejs'
import styles from './LintsSlide.module.css'

const LINTS = [
  { severity: 'error', name: 'no-unbounded-timeout', desc: 'http.Get() sin timeout puede bloquear el proceso forever' },
  { severity: 'error', name: 'no-wall-clock-ordering', desc: 'time.Now() para ordenar eventos entre máquinas distintas' },
  { severity: 'error', name: 'no-unfenced-lease', desc: 'Actuar como líder basándose solo en un lease temporal sin fencing' },
  { severity: 'error', name: 'no-partial-failure-ignore', desc: 'Dos llamadas de red independientes sin transacción ni saga' },
  { severity: 'error', name: 'require-cas-for-uniqueness', desc: 'Check-then-act en réplicas separadas → race condition' },
  { severity: 'error', name: 'no-single-node-truth', desc: 'Auto-declararse líder sin que una mayoría (quórum) lo confirme' },
  { severity: 'error', name: 'no-assume-network-success', desc: 'Asumir que sin respuesta = falló; reintentar sin idempotencia duplica' },
  { severity: 'warn', name: 'require-retry-backoff', desc: 'Reintentar sin exponential backoff causa thundering herd' },
  { severity: 'warn', name: 'require-idempotency-key', desc: 'Operación con side effects sin clave de idempotencia' },
  { severity: 'warn', name: 'prefer-monotonic-clock', desc: 'time.time() para medir duraciones (puede saltar por NTP)' },
  { severity: 'warn', name: 'require-circuit-breaker', desc: 'Reintentar indefinidamente contra un servicio caído satura a todos' },
]

export default function LintsSlide({ isActive }) {
  const gridRef = useRef(null)
  const animated = useRef(false)

  useEffect(() => {
    if (!isActive || !gridRef.current || animated.current) return
    animated.current = true

    anime({
      targets: gridRef.current.querySelectorAll('[data-card]'),
      opacity: [0, 1],
      translateY: [30, 0],
      scale: [0.95, 1],
      delay: anime.stagger(80),
      duration: 500,
      easing: 'easeOutCubic',
    })

    return () => { animated.current = false }
  }, [isActive])

  return (
    <div>
      <h2 className={styles.slideTitle}>Distributed Systems Lints</h2>
      <p className={styles.subtitle}>Reglas para detectar errores comunes en código distribuido</p>

      <div className={styles.grid} ref={gridRef}>
        {LINTS.map((lint, i) => (
          <div
            key={i}
            data-card
            className={`${styles.card} ${styles[lint.severity]}`}
            style={{ opacity: 0 }}
          >
            <div className={styles.severity}>{lint.severity}</div>
            <div className={styles.lintName}>{lint.name}</div>
            <div className={styles.desc}>{lint.desc}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
