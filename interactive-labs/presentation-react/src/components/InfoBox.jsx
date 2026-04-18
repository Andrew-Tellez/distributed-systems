import styles from './InfoBox.module.css'

export function BadBox({ children }) {
  return <div className={`${styles.box} ${styles.bad}`}>{children}</div>
}

export function GoodBox({ children }) {
  return <div className={`${styles.box} ${styles.good}`}>{children}</div>
}

export function InfoBox({ children }) {
  return <div className={`${styles.box} ${styles.info}`}>{children}</div>
}
