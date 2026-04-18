import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import styles from './Modal.module.css'

export default function Modal({ open, onClose, title, subtitle, children }) {
  const bodyRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)

    // Bloquea scroll del body sin perder la posición
    const scrollY = window.scrollY
    document.body.style.position = 'fixed'
    document.body.style.top = `-${scrollY}px`
    document.body.style.width = '100%'

    // Scroll al top del contenido del modal al abrir
    requestAnimationFrame(() => {
      bodyRef.current?.scrollTo?.({ top: 0, behavior: 'auto' })
    })

    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.position = ''
      document.body.style.top = ''
      document.body.style.width = ''
      window.scrollTo(0, scrollY)
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      className={styles.backdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={styles.modal}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div>
            <h2 className={styles.title}>{title}</h2>
            {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="Cerrar"
          >
            ✕
          </button>
        </header>
        <div className={styles.body} ref={bodyRef}>{children}</div>
      </div>
    </div>,
    document.body,
  )
}

export function InfoButton({ icon = '📖', label, onClick }) {
  return (
    <button
      type="button"
      className={styles.openBtn}
      onClick={onClick}
    >
      <span className={styles.openBtnIcon}>{icon}</span>
      <span className={styles.openBtnLabel}>{label}</span>
      <span className={styles.openBtnArrow}>→</span>
    </button>
  )
}
