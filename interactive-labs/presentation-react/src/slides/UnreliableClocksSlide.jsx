import { useRef, useState } from 'react'
import anime from 'animejs'
import AnimationStage from '../components/AnimationStage'
import { BadBox, GoodBox, InfoBox } from '../components/InfoBox'
import styles from './UnreliableClocksSlide.module.css'

const CLOCK_SNIPPETS = [
  {
    id: 'lamport',
    label: 'lamport.service.ts',
    desc: 'Lamport Clock — orden parcial',
    code: `import { Injectable } from '@nestjs/common'

@Injectable()
export class LamportClock {
  private counter = 0

  // Evento local
  tick(): number {
    return ++this.counter
  }

  // Recibir mensaje de otro nodo
  update(remote: number): number {
    this.counter = Math.max(
      this.counter,
      remote,
    ) + 1
    return this.counter
  }

  current(): number {
    return this.counter
  }
}

// Uso:
// const ts = lamport.tick()
// await publish({ event, ts })
// al recibir: lamport.update(msg.ts)`,
  },
  {
    id: 'vector',
    label: 'vector-clock.service.ts',
    desc: 'Vector Clock — detecta concurrencia',
    code: `import { Injectable } from '@nestjs/common'

export type VectorTs = Record<string, number>
export type Compare =
  | 'before'
  | 'after'
  | 'equal'
  | 'concurrent'

@Injectable()
export class VectorClock {
  private vec: VectorTs = {}

  constructor(private nodeId: string) {
    this.vec[nodeId] = 0
  }

  tick(): VectorTs {
    this.vec[this.nodeId]++
    return { ...this.vec }
  }

  merge(remote: VectorTs): VectorTs {
    for (const [k, v] of Object.entries(remote)) {
      this.vec[k] = Math.max(
        this.vec[k] ?? 0,
        v,
      )
    }
    this.vec[this.nodeId]++
    return { ...this.vec }
  }

  static compare(a: VectorTs, b: VectorTs): Compare {
    let less = false
    let greater = false
    const keys = new Set([
      ...Object.keys(a),
      ...Object.keys(b),
    ])
    for (const k of keys) {
      const va = a[k] ?? 0
      const vb = b[k] ?? 0
      if (va < vb) less = true
      if (va > vb) greater = true
    }
    if (less && !greater) return 'before'
    if (greater && !less) return 'after'
    if (!less && !greater) return 'equal'
    return 'concurrent' // conflicto real
  }
}`,
  },
  {
    id: 'hlc',
    label: 'hlc.service.ts',
    desc: 'Hybrid Logical Clock (CockroachDB)',
    code: `import { Injectable } from '@nestjs/common'

export interface HlcTs {
  pt: number  // physical time (ms)
  l: number   // logical counter
}

@Injectable()
export class HybridLogicalClock {
  private lastPhysical = 0
  private logical = 0

  now(): HlcTs {
    const pt = Date.now()
    if (pt > this.lastPhysical) {
      this.lastPhysical = pt
      this.logical = 0
    } else {
      this.logical++
    }
    return {
      pt: this.lastPhysical,
      l: this.logical,
    }
  }

  update(remote: HlcTs): HlcTs {
    const pt = Date.now()
    const maxPt = Math.max(
      pt,
      this.lastPhysical,
      remote.pt,
    )

    if (
      maxPt === this.lastPhysical &&
      maxPt === remote.pt
    ) {
      this.logical =
        Math.max(this.logical, remote.l) + 1
    } else if (maxPt === this.lastPhysical) {
      this.logical++
    } else if (maxPt === remote.pt) {
      this.logical = remote.l + 1
    } else {
      this.logical = 0
    }

    this.lastPhysical = maxPt
    return {
      pt: maxPt,
      l: this.logical,
    }
  }
}`,
  },
  {
    id: 'uuid7',
    label: 'uuid-v7.service.ts',
    desc: 'UUIDv7 — IDs sortables por tiempo',
    code: `// npm install uuid@10

import { Injectable } from '@nestjs/common'
import { v7 as uuidv7 } from 'uuid'

@Injectable()
export class EventService {
  create(payload: unknown) {
    // UUIDv7: 48 bits de timestamp + random
    // Lexicográficamente ordenable
    const id = uuidv7()
    return {
      id,
      payload,
      createdAt: new Date(),
    }
  }
}

// Ejemplo de IDs generados (ordenables):
// 018f3e1c-0a2b-7abc-8def-123456789abc
// 018f3e1c-0a2c-7def-9abc-abcdef123456
// 018f3e1c-0a2d-7012-8345-678901234567
//         ^^^^^^^^ tiempo (ms Unix)

// Ventajas:
// - Sortable como string o binario
// - Mejor para índices B-tree que UUIDv4
// - Sin coordinación entre nodos
//
// Limitaciones:
// - Sigue usando wall-clock (drift entre nodos)
// - No sirve para decidir conflictos reales
// - Para causalidad: usa Lamport/Vector/HLC`,
  },
  {
    id: 'idempotency',
    label: 'idempotency.guard.ts',
    desc: 'Idempotencia con UUIDv4',
    code: `import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ConflictException,
} from '@nestjs/common'
import { Redis } from 'ioredis'

@Injectable()
export class IdempotencyGuard implements CanActivate {
  constructor(private redis: Redis) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest()
    const key = req.headers['idempotency-key']
    if (!key) return true

    // SET key EX 86400 NX — solo si no existe
    const ok = await this.redis.set(
      \`idem:\${key}\`,
      '1',
      'EX',
      86_400,
      'NX',
    )
    if (!ok) {
      throw new ConflictException(
        'Duplicate request',
      )
    }
    return true
  }
}

// Uso en controller:
// @UseGuards(IdempotencyGuard)
// @Post('charges')
// charge(@Body() dto: ChargeDto) { ... }`,
  },
]

const CX_A = 200, CX_B = 600, CY = 130, R = 70

function ClockMarkers({ cx, cy, r, color }) {
  return Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2
    return (
      <line key={i}
        x1={cx + Math.cos(a) * (r - 8)} y1={cy + Math.sin(a) * (r - 8)}
        x2={cx + Math.cos(a) * (r - 2)} y2={cy + Math.sin(a) * (r - 2)}
        stroke={color} strokeWidth={i % 3 === 0 ? 2.5 : 1} opacity="0.5"
      />
    )
  })
}

export default function UnreliableClocksSlide() {
  const svgRef = useRef(null)
  const [activeTab, setActiveTab] = useState('lamport')
  const [collapsed, setCollapsed] = useState(false)
  const active = CLOCK_SNIPPETS.find(s => s.id === activeTab)

  function handlePlay(done) {
    const svg = svgRef.current
    if (!svg) return
    svg.querySelectorAll('.uc-anim').forEach(el => { el.style.opacity = '0' })

    const tl = anime.timeline({ easing: 'easeOutCubic', complete: done })

    // Phase 1: Show clocks
    tl.add({
      targets: '.uc-clock',
      opacity: [0, 1],
      scale: [0.8, 1],
      duration: 600,
      delay: anime.stagger(200),
    })
    // Timestamps
    .add({
      targets: '.uc-ts',
      opacity: [0, 1],
      duration: 400,
    }, '-=200')

    // Rotate hands — A faster (drifted)
    .add({
      targets: '#uc-hand-a',
      rotate: [0, 396],
      duration: 2800,
      easing: 'linear',
    })
    .add({
      targets: '#uc-hand-b',
      rotate: [0, 360],
      duration: 2800,
      easing: 'linear',
    }, '-=2800')

    // Phase 2: Write boxes
    .add({
      targets: '#uc-write-b',
      opacity: [0, 1],
      translateY: [12, 0],
      duration: 500,
    })
    .add({
      targets: '#uc-write-a',
      opacity: [0, 1],
      translateY: [12, 0],
      duration: 500,
    }, '-=300')

    // DB box
    .add({
      targets: '#uc-db',
      opacity: [0, 1],
      scale: [0.85, 1],
      duration: 400,
    })
    // Arrows
    .add({
      targets: '.uc-arrow',
      strokeDashoffset: [anime.setDashoffset, 0],
      opacity: [0, 0.7],
      duration: 600,
    })
    // Conflict text
    .add({
      targets: '#uc-conflict',
      opacity: [0, 1],
      duration: 400,
    })
    // LWW result with shake
    .add({
      targets: '#uc-lww',
      opacity: [0, 1],
      duration: 300,
    })
    .add({
      targets: '#uc-lww',
      translateX: [-5, 5, -4, 4, -2, 2, 0],
      duration: 500,
    })
    // Strikethrough on Bob
    .add({
      targets: '#uc-strike',
      opacity: [0, 1],
      scaleX: [0, 1],
      duration: 400,
    })

    // Phase 3: Solution
    .add({
      targets: '.uc-clock',
      opacity: [1, 0.3],
      duration: 600,
      delay: 400,
    })
    .add({
      targets: '#uc-lamport',
      opacity: [0, 1],
      duration: 500,
    }, '-=300')
    .add({
      targets: '.uc-counter',
      opacity: [0, 1],
      scale: [0.5, 1],
      delay: anime.stagger(250),
      duration: 350,
      easing: 'easeOutBack',
    })
    .add({
      targets: '#uc-solution',
      opacity: [0, 1],
      translateY: [8, 0],
      duration: 500,
    })
    .add({
      targets: '#uc-vector',
      opacity: [0, 1],
      duration: 400,
    })
  }

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
      <h2 className={styles.slideTitle}>Relojes No Confiables</h2>
      <p className={styles.concept}>
        Cada máquina tiene su reloj con desviación (drift). NTP puede sincronizar pero con error de milisegundos.
        Usar timestamps del sistema para ordenar eventos entre nodos causa pérdida silenciosa de datos.
      </p>

      <AnimationStage onPlay={handlePlay} height={400}>
        <svg ref={svgRef} viewBox="0 0 800 400">
          <defs>
            <filter id="clockGlow">
              <feGaussianBlur stdDeviation="3" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Clock A */}
          <g className="uc-clock" style={{ opacity: 0, transformOrigin: `${CX_A}px ${CY}px` }}>
            <circle cx={CX_A} cy={CY} r={R} fill="none" stroke="var(--red)" strokeWidth="2" opacity="0.5"/>
            <ClockMarkers cx={CX_A} cy={CY} r={R} color="var(--red)"/>
            <circle cx={CX_A} cy={CY} r="4" fill="var(--red)"/>
            <line id="uc-hand-a" x1={CX_A} y1={CY} x2={CX_A} y2={CY - R + 18}
              stroke="var(--red)" strokeWidth="3" strokeLinecap="round"
              style={{ transformOrigin: `${CX_A}px ${CY}px` }}/>
            <text x={CX_A} y={CY - R - 14} textAnchor="middle" fill="var(--red)" fontSize="13" fontWeight="600">
              Nodo A — adelantado
            </text>
          </g>
          <text className="uc-ts uc-anim" x={CX_A} y={CY + R + 24} textAnchor="middle" fill="var(--red)" fontSize="12" fontFamily="JetBrains Mono, monospace" style={{ opacity: 0 }}>10:00:00.005</text>

          {/* Clock B */}
          <g className="uc-clock" style={{ opacity: 0, transformOrigin: `${CX_B}px ${CY}px` }}>
            <circle cx={CX_B} cy={CY} r={R} fill="none" stroke="var(--green)" strokeWidth="2" opacity="0.5"/>
            <ClockMarkers cx={CX_B} cy={CY} r={R} color="var(--green)"/>
            <circle cx={CX_B} cy={CY} r="4" fill="var(--green)"/>
            <line id="uc-hand-b" x1={CX_B} y1={CY} x2={CX_B} y2={CY - R + 18}
              stroke="var(--green)" strokeWidth="3" strokeLinecap="round"
              style={{ transformOrigin: `${CX_B}px ${CY}px` }}/>
            <text x={CX_B} y={CY - R - 14} textAnchor="middle" fill="var(--green)" fontSize="13" fontWeight="600">
              Nodo B — correcto
            </text>
          </g>
          <text className="uc-ts uc-anim" x={CX_B} y={CY + R + 24} textAnchor="middle" fill="var(--green)" fontSize="12" fontFamily="JetBrains Mono, monospace" style={{ opacity: 0 }}>10:00:00.000</text>

          {/* Write boxes */}
          <g id="uc-write-a" className="uc-anim" style={{ opacity: 0 }}>
            <rect x={CX_A - 88} y={240} width={176} height={32} rx="6" fill="none" stroke="var(--red)" strokeWidth="1.5"/>
            <text x={CX_A} y={260} textAnchor="middle" fill="var(--red)" fontSize="11" fontFamily="JetBrains Mono, monospace">SET name=&apos;Alice&apos; @.005</text>
          </g>
          <g id="uc-write-b" className="uc-anim" style={{ opacity: 0 }}>
            <rect x={CX_B - 88} y={240} width={176} height={32} rx="6" fill="none" stroke="var(--green)" strokeWidth="1.5"/>
            <text x={CX_B} y={260} textAnchor="middle" fill="var(--green)" fontSize="11" fontFamily="JetBrains Mono, monospace">SET name=&apos;Bob&apos; @.003</text>
          </g>

          {/* DB */}
          <g id="uc-db" className="uc-anim" style={{ opacity: 0, transformOrigin: '400px 310px' }}>
            <rect x="330" y="296" width="140" height="34" rx="8" fill="var(--bg-card)" stroke="var(--border)" strokeWidth="1.5"/>
            <text x="400" y="318" textAnchor="middle" fill="var(--text-primary)" fontSize="12" fontWeight="600">Database (LWW)</text>
          </g>
          <line className="uc-arrow uc-anim" x1={CX_A + 50} y1="272" x2="345" y2="296" stroke="var(--red)" strokeWidth="1.5" strokeDasharray="200" style={{ opacity: 0 }}/>
          <line className="uc-arrow uc-anim" x1={CX_B - 50} y1="272" x2="455" y2="296" stroke="var(--green)" strokeWidth="1.5" strokeDasharray="200" style={{ opacity: 0 }}/>

          {/* Conflict */}
          <text id="uc-conflict" className="uc-anim" x="400" y="350" textAnchor="middle" fill="var(--text-dim)" fontSize="11" fontFamily="JetBrains Mono, monospace" style={{ opacity: 0 }}>.005 &gt; .003 → Alice gana</text>
          <g id="uc-lww" className="uc-anim" style={{ opacity: 0 }}>
            <text x="400" y="374" textAnchor="middle" fill="var(--red)" fontSize="14" fontWeight="700">Bob se pierde silenciosamente</text>
          </g>
          <line id="uc-strike" className="uc-anim" x1={CX_B - 85} y1="256" x2={CX_B + 85} y2="256" stroke="var(--red)" strokeWidth="2.5" style={{ opacity: 0, transformOrigin: `${CX_B}px 256px` }}/>

          {/* Lamport solution */}
          <g id="uc-lamport" className="uc-anim" style={{ opacity: 0 }}>
            <text x="400" y="40" textAnchor="middle" fill="var(--accent)" fontSize="14" fontWeight="700">Lamport Clock</text>
          </g>
          {[1, 2, 3].map((n, i) => (
            <g key={n} className="uc-counter uc-anim" style={{ opacity: 0, transformOrigin: `${370 + i * 40}px 65px` }}>
              <rect x={355 + i * 40} y={50} width={30} height={26} rx="6" fill="var(--bg-elevated)" stroke="var(--accent)" strokeWidth="1.5"/>
              <text x={370 + i * 40} y={68} textAnchor="middle" fill="var(--accent)" fontSize="14" fontWeight="700" fontFamily="JetBrains Mono, monospace">{n}</text>
            </g>
          ))}
          <text id="uc-solution" className="uc-anim" x="400" y="395" textAnchor="middle" fill="var(--green)" fontSize="13" fontWeight="600" style={{ opacity: 0 }}>Orden causal garantizado sin reloj físico</text>
          <text id="uc-vector" className="uc-anim" x="400" y="412" textAnchor="middle" fill="var(--accent)" fontSize="11" fontFamily="JetBrains Mono, monospace" style={{ opacity: 0 }}>
            {'{'} A:1, B:0 {'}'} → {'{'} A:1, B:1 {'}'}
          </text>
        </svg>
      </AnimationStage>

      <div className={styles.explanations}>
        <BadBox><strong>Last Write Wins:</strong> timestamps de reloj de pared para resolver conflictos. Si un nodo está adelantado, sus escrituras "ganan" aunque ocurran antes. Datos perdidos silenciosamente.</BadBox>
        <GoodBox><strong>Relojes lógicos:</strong> Lamport y Vector clocks capturan causalidad sin depender de la hora del sistema. Cada evento incrementa un contador — el orden se preserva sin drift.</GoodBox>
        <InfoBox>
          💡 <strong>Wall-clock vs Monotonic:</strong> <code>time.time()</code> (wall-clock) puede saltar
          hacia atrás por NTP — nunca lo uses para medir duraciones ni ordenar eventos.
          <code>time.monotonic()</code> solo avanza, ideal para timeouts y latencias locales.
        </InfoBox>
      </div>
      </div>

      <aside className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''}`}>
        <button
          type="button"
          className={styles.sidebarToggle}
          onClick={() => setCollapsed(c => !c)}
          aria-label={collapsed ? 'Expandir código' : 'Colapsar código'}
        >
          {collapsed ? '‹' : '›'}
        </button>

        {!collapsed && (
          <div className={styles.sidebarInner}>
            <div className={styles.sidebarHeader}>
              <span className={styles.sidebarDot} />
              <span className={styles.sidebarTitle}>NestJS + TypeScript</span>
            </div>
            <p className={styles.sidebarSubtitle}>Relojes lógicos, HLC, UUIDv7 e idempotencia</p>

            <div className={styles.tabs}>
              {CLOCK_SNIPPETS.map(snip => (
                <button
                  key={snip.id}
                  type="button"
                  className={`${styles.tab} ${activeTab === snip.id ? styles.tabActive : ''}`}
                  onClick={() => setActiveTab(snip.id)}
                >
                  {snip.label}
                </button>
              ))}
            </div>

            <div className={styles.codeSection}>
              <div className={styles.codeLabel}>{active.desc}</div>
              <pre className={styles.codeBlock}>
                <code>{active.code}</code>
              </pre>

              <InfoBox>
                🧠 <strong>Cuándo usar cada uno:</strong>
                <br/>• <code>Lamport</code> → orden parcial de eventos de un actor.
                <br/>• <code>Vector</code> → detectar escrituras concurrentes reales.
                <br/>• <code>HLC</code> → timestamps "casi reales" + causalidad (Cockroach, Yugabyte).
                <br/>• <code>UUIDv7</code> → primary keys ordenables (NO resuelve causalidad).
                <br/>• <code>UUIDv4 + Idempotency</code> → dedupe de requests.
              </InfoBox>
            </div>
          </div>
        )}

        {collapsed && (
          <div className={styles.collapsedLabel}>
            <span>CÓDIGO</span>
          </div>
        )}
      </aside>
    </div>
  )
}
