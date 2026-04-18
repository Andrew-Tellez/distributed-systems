import { useRef, useEffect, useState } from 'react'
import anime from 'animejs'
import AnimationStage from '../components/AnimationStage'
import { BadBox, GoodBox, InfoBox } from '../components/InfoBox'
import styles from './UnreliableNetworksSlide.module.css'

const NEST_SNIPPETS = [
  {
    id: 'util',
    label: 'retry.util.ts',
    desc: 'Exponential backoff + Full Jitter',
    code: `export function fullJitter(
  attempt: number,
  baseMs = 100,
  capMs = 30_000,
): number {
  const expo = Math.min(
    capMs,
    baseMs * 2 ** attempt,
  )
  // Full Jitter (AWS)
  return Math.random() * expo
}

export const sleep = (ms: number) =>
  new Promise(r => setTimeout(r, ms))`,
  },
  {
    id: 'service',
    label: 'resilient-http.service.ts',
    desc: 'Retry + Circuit Breaker inyectable',
    code: `import {
  Injectable,
  Logger,
  HttpException,
} from '@nestjs/common'
import { HttpService } from '@nestjs/axios'
import { firstValueFrom } from 'rxjs'
import { fullJitter, sleep } from './retry.util'

@Injectable()
export class ResilientHttpService {
  private readonly logger = new Logger(
    ResilientHttpService.name,
  )
  private failures = 0
  private openedAt: number | null = null
  private readonly THRESHOLD = 5
  private readonly COOLDOWN_MS = 30_000

  constructor(private readonly http: HttpService) {}

  async get<T>(
    url: string,
    maxAttempts = 5,
  ): Promise<T> {
    if (this.circuitOpen()) {
      throw new HttpException('Circuit OPEN', 503)
    }

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const { data } = await firstValueFrom(
          this.http.get<T>(url, { timeout: 5_000 }),
        )
        this.onSuccess()
        return data
      } catch (err) {
        this.onFailure()
        if (attempt === maxAttempts - 1) throw err
        const delay = fullJitter(attempt)
        this.logger.warn(
          \`Intento \${attempt + 1} falló, \` +
          \`retry en \${delay.toFixed(0)}ms\`,
        )
        await sleep(delay)
      }
    }
    throw new Error('unreachable')
  }

  private circuitOpen(): boolean {
    return (
      this.openedAt !== null &&
      Date.now() - this.openedAt < this.COOLDOWN_MS
    )
  }

  private onFailure() {
    if (++this.failures >= this.THRESHOLD) {
      this.openedAt = Date.now()
    }
  }

  private onSuccess() {
    this.failures = 0
    this.openedAt = null
  }
}`,
  },
  {
    id: 'resilience',
    label: 'nestjs-resilience',
    desc: 'Librería con estrategias ya implementadas',
    code: `// 1 · Instalación
// npm install nestjs-resilience

// 2 · Registro del módulo
import { Module } from '@nestjs/common'
import { ResilienceModule } from 'nestjs-resilience'

@Module({
  imports: [ResilienceModule.forRoot()],
})
export class AppModule {}

// 3 · Uso con decorador @UseResilience
import {
  UseResilience,
  TimeoutStrategy,
  RetryStrategy,
  CircuitBreakerStrategy,
  ResilienceFactory,
} from 'nestjs-resilience'

@Injectable()
export class UsersService {
  @UseResilience(
    new TimeoutStrategy(1000),
    new RetryStrategy({
      maxRetries: 5,
      shouldRetry: () => true,
    }),
    new CircuitBreakerStrategy({
      failureThreshold: 5,
      successThreshold: 2,
    }),
    ResilienceFactory.createFallback(
      (id) => new NullUserObject(id),
    ),
  )
  async getUser(id: number): Promise<User> {
    return firstValueFrom(
      this.http.get(
        \`https://api/users/\${id}\`,
      ),
    )
  }
}

// 4 · Alternativa: Pipeline con ResilienceCommand
@Injectable()
export class GetUserCommand extends ResilienceCommand {
  constructor(
    private factory: ResilienceFactory,
    private users: UsersService,
  ) {
    super([
      factory.createTimeout(1000),
      factory.createRetry({ maxRetries: 3 }),
      factory.createCircuitBreaker({
        failureThreshold: 5,
      }),
      ResilienceFactory.createFallback(
        (id) => new NullUserObject(id),
      ),
    ])
  }

  async run(id: number): Promise<User> {
    return this.users.getUser(id)
  }
}

// Estrategias disponibles:
// Timeout · Retry · CircuitBreaker
// Bulkhead · Fallback · Throttle
// HealthCheck · Cache · Deduplicate`,
  },
  {
    id: 'module',
    label: 'payments.module.ts',
    desc: 'Registro e inyección del servicio',
    code: `import { Module, Injectable } from '@nestjs/common'
import { HttpModule } from '@nestjs/axios'
import { ResilientHttpService } from './resilient-http.service'

@Module({
  imports: [
    HttpModule.register({
      timeout: 5_000,
      maxRedirects: 3,
    }),
  ],
  providers: [ResilientHttpService],
  exports: [ResilientHttpService],
})
export class PaymentsModule {}

// payments.service.ts
@Injectable()
export class PaymentsService {
  constructor(
    private http: ResilientHttpService,
  ) {}

  charge(id: string) {
    return this.http.get(
      \`https://api/charges/\${id}\`,
    )
  }
}`,
  },
]

export default function UnreliableNetworksSlide({ isActive }) {
  const svgRef = useRef(null)
  const barsRef = useRef(null)
  const [activeTab, setActiveTab] = useState('util')
  const [collapsed, setCollapsed] = useState(false)
  const active = NEST_SNIPPETS.find(s => s.id === activeTab)

  function handlePlay(done) {
    const svg = svgRef.current
    if (!svg) return

    // Reset everything
    const els = svg.querySelectorAll('.net-anim')
    els.forEach(el => { el.style.opacity = '0' })
    svg.querySelector('#net-scenario-text').textContent = ''

    const tl = anime.timeline({
      easing: 'easeInOutQuad',
      complete: () => {
        animateBackoff()
        done?.()
      },
    })

    // ── Scenario 1: Request lost ──
    tl.add({
      duration: 100,
      begin: () => {
        svg.querySelector('#net-scenario-text').textContent = '1. Request se pierde en la red'
        anime.set('#net-scenario', { opacity: 1 })
      }
    })
    .add({ targets: '#net-scenario', opacity: [0, 1], translateY: [-10, 0], duration: 400 })
    // Packet leaves client
    .add({
      targets: '#net-pkt1',
      opacity: [0, 1],
      cx: [130, 420],
      duration: 900,
      easing: 'easeInQuad',
    })
    // Explosion at midpoint
    .add({
      targets: '#net-explosion line',
      opacity: [0, 1],
      strokeDashoffset: [20, 0],
      duration: 300,
      easing: 'easeOutExpo',
    })
    .add({
      targets: '#net-pkt1',
      opacity: [1, 0],
      r: [8, 0],
      duration: 200,
    }, '-=200')
    // Scatter particles
    .add({
      targets: '.net-particle-1',
      opacity: [1, 0],
      translateX: () => anime.random(-40, 40),
      translateY: () => anime.random(-40, 40),
      scale: [1, 0],
      duration: 500,
    }, '-=200')
    // Timer appears
    .add({
      targets: '#net-timer1',
      opacity: [0, 1],
      duration: 400,
    })
    .add({ duration: 800 })
    // Cleanup scenario 1
    .add({
      targets: '#net-scenario, #net-explosion line, #net-timer1, .net-particle-1',
      opacity: 0,
      duration: 300,
    })

    // ── Scenario 2: Request queued (slow) ──
    .add({
      duration: 100,
      begin: () => {
        svg.querySelector('#net-scenario-text').textContent = '2. Request en cola — llega MUY tarde'
      }
    })
    .add({ targets: '#net-scenario', opacity: [0, 1], duration: 300 })
    // Packet leaves fast then slows
    .add({
      targets: '#net-pkt2',
      opacity: [0, 1],
      cx: [130, 320],
      duration: 500,
    })
    .add({
      targets: '#net-pkt2',
      cx: [320, 340],
      duration: 1800,
      easing: 'easeInOutSine',
    })
    // Timer counting
    .add({
      targets: '#net-timer2',
      opacity: [0, 1],
      duration: 300,
    }, '-=1600')
    // Timeout flash
    .add({
      targets: '#net-timeout-text',
      opacity: [0, 1],
      scale: [0.8, 1],
      duration: 400,
    })
    // Packet ghost-arrives too late
    .add({
      targets: '#net-pkt2',
      cx: [340, 680],
      opacity: [0.5, 0.15],
      duration: 700,
      easing: 'easeInQuad',
    })
    .add({ duration: 600 })
    // Cleanup
    .add({
      targets: '#net-scenario, #net-pkt2, #net-timer2, #net-timeout-text',
      opacity: 0,
      duration: 300,
    })

    // ── Scenario 3: Response lost ──
    .add({
      duration: 100,
      begin: () => {
        svg.querySelector('#net-scenario-text').textContent = '3. Respuesta se pierde — estado ambiguo'
      }
    })
    .add({ targets: '#net-scenario', opacity: [0, 1], duration: 300 })
    // Packet reaches server
    .add({
      targets: '#net-pkt3',
      opacity: [0, 1],
      cx: [130, 670],
      duration: 900,
    })
    // Server flashes green
    .add({
      targets: '#net-server-glow',
      opacity: [0, 0.6, 0],
      duration: 600,
    })
    // Response packet starts back
    .add({
      targets: '#net-resp',
      opacity: [0, 1],
      cx: [670, 420],
      duration: 600,
    })
    // Break + response lost
    .add({
      targets: '#net-explosion2 line',
      opacity: [0, 1],
      duration: 250,
    })
    .add({
      targets: '#net-resp',
      opacity: 0,
      r: [7, 0],
      duration: 250,
    }, '-=200')
    // Client confusion
    .add({
      targets: '#net-ambiguous',
      opacity: [0, 1],
      scale: [0.8, 1],
      duration: 500,
      easing: 'easeOutBack',
    })
  }

  function animateBackoff() {
    if (!barsRef.current) return
    const fills = barsRef.current.querySelectorAll('[data-fill]')
    fills.forEach((fill, i) => {
      const widths = [12, 25, 50, 100]
      anime({
        targets: fill,
        width: `${widths[i]}%`,
        delay: i * 300,
        duration: 600,
        easing: 'easeOutCubic',
      })
    })
  }

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
      <h2 className={styles.slideTitle}>Redes No Confiables</h2>
      <p className={styles.concept}>
        Un mensaje puede: perderse, quedar en cola, el nodo puede crashear,
        o la respuesta puede perderse. Lo único que sabes es que no llegó respuesta.
      </p>

      <AnimationStage onPlay={handlePlay} height={340}>
        <svg ref={svgRef} viewBox="0 0 800 340">
          <defs>
            <filter id="pktGlow">
              <feGaussianBlur stdDeviation="4" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Client */}
          <rect x="40" y="130" width="110" height="50" rx="10" fill="#10102a" stroke="var(--accent)" strokeWidth="1.5"/>
          <text x="95" y="160" fill="var(--accent)" textAnchor="middle" fontSize="13" fontWeight="600">Client</text>

          {/* Server */}
          <rect x="650" y="130" width="110" height="50" rx="10" fill="#10102a" stroke="var(--accent)" strokeWidth="1.5"/>
          <rect id="net-server-glow" x="648" y="128" width="114" height="54" rx="11" fill="none" stroke="var(--green)" strokeWidth="3" opacity="0" className="net-anim"/>
          <text x="705" y="160" fill="var(--accent)" textAnchor="middle" fontSize="13" fontWeight="600">Server</text>

          {/* Network line */}
          <line x1="150" y1="155" x2="650" y2="155" stroke="#1e1e4a" strokeWidth="1" strokeDasharray="6,4"/>

          {/* Scenario label */}
          <g id="net-scenario" className="net-anim" style={{ opacity: 0 }}>
            <text id="net-scenario-text" x="400" y="40" fill="var(--text-primary)" textAnchor="middle" fontSize="15" fontWeight="600"/>
          </g>

          {/* Scenario 1: Packet + explosion */}
          <circle id="net-pkt1" className="net-anim" cx="130" cy="155" r="8" fill="var(--green)" filter="url(#pktGlow)" style={{ opacity: 0 }}/>
          {[0,1,2,3,4,5].map(i => (
            <circle key={i} className="net-particle-1 net-anim" cx="420" cy="155" r="3"
              fill={i % 2 === 0 ? 'var(--red)' : 'var(--yellow)'} style={{ opacity: 0 }}/>
          ))}
          <g id="net-explosion" transform="translate(420,155)">
            {[0, 45, 90, 135, 180, 225, 270, 315].map(angle => (
              <line key={angle} x1="0" y1="0"
                x2={Math.cos(angle * Math.PI / 180) * 22}
                y2={Math.sin(angle * Math.PI / 180) * 22}
                stroke="var(--red)" strokeWidth="2" strokeLinecap="round"
                className="net-anim" style={{ opacity: 0 }}/>
            ))}
          </g>
          <text id="net-timer1" className="net-anim" x="95" y="220" fill="var(--yellow)" textAnchor="middle" fontSize="12" style={{ opacity: 0 }}>⏱ Timeout...</text>

          {/* Scenario 2: Slow packet */}
          <circle id="net-pkt2" className="net-anim" cx="130" cy="155" r="8" fill="var(--yellow)" filter="url(#pktGlow)" style={{ opacity: 0 }}/>
          <text id="net-timer2" className="net-anim" x="95" y="220" fill="var(--yellow)" textAnchor="middle" fontSize="12" style={{ opacity: 0 }}>⏱ 1s... 2s... 3s...</text>
          <text id="net-timeout-text" className="net-anim" x="95" y="245" fill="var(--red)" textAnchor="middle" fontSize="13" fontWeight="700" style={{ opacity: 0 }}>TIMEOUT</text>

          {/* Scenario 3: Response lost */}
          <circle id="net-pkt3" className="net-anim" cx="130" cy="155" r="8" fill="var(--green)" filter="url(#pktGlow)" style={{ opacity: 0 }}/>
          <circle id="net-resp" className="net-anim" cx="670" cy="155" r="7" fill="var(--purple)" filter="url(#pktGlow)" style={{ opacity: 0 }}/>
          <g id="net-explosion2" transform="translate(420,155)">
            {[0, 60, 120, 180, 240, 300].map(angle => (
              <line key={angle} x1="0" y1="0"
                x2={Math.cos(angle * Math.PI / 180) * 18}
                y2={Math.sin(angle * Math.PI / 180) * 18}
                stroke="var(--red)" strokeWidth="2" strokeLinecap="round"
                className="net-anim" style={{ opacity: 0 }}/>
            ))}
          </g>
          <g id="net-ambiguous" className="net-anim" style={{ opacity: 0 }}>
            <rect x="25" y="200" width="150" height="34" rx="8" fill="rgba(255,68,102,0.1)" stroke="var(--red)" strokeWidth="1"/>
            <text x="100" y="222" fill="var(--red)" textAnchor="middle" fontSize="12" fontWeight="600">¿Se ejecutó o no? 🤷</text>
          </g>
        </svg>
      </AnimationStage>

      {/* Backoff visualization */}
      <div className={styles.backoffSection} ref={barsRef}>
        <div className={styles.backoffTitle}>Exponential Backoff + Jitter</div>
        <div className={styles.backoffBars}>
          {[
            { label: '100ms', width: 12 },
            { label: '200ms', width: 25 },
            { label: '400ms', width: 50 },
            { label: '800ms', width: 100 },
          ].map((bar, i) => (
            <div className={styles.backoffRow} key={i}>
              <span className={styles.barLabel}>{bar.label}</span>
              <div className={styles.barTrack}>
                <div className={styles.barFill} data-fill style={{ width: 0 }}/>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className={styles.explanations}>
        <BadBox>Sin timeout → bloqueo infinito. Sin retry → falla permanente al primer error.</BadBox>
        <GoodBox>Timeout explícito + Exponential Backoff + Jitter + Circuit Breaker</GoodBox>
        <InfoBox>
          💡 <strong>Detección de fallas:</strong> silencio = ambigüedad. Usa heartbeats bidireccionales
          y failure detectors (ej. Phi Accrual) que dan probabilidad, no booleano.
          <br/>
          💡 <strong>¿Qué timeout elegir?</strong> mide el p99 de latencia de tu red como base;
          considera timeouts adaptativos (estilo TCP RTT).
        </InfoBox>

        <InfoBox>
          🔁 <strong>Guía rápida — Backoff, Jitter y estrategias de retry</strong>
          <br/><br/>
          <strong>Retry ingenuo (malo):</strong> reintentar inmediato → satura al servidor y causa
          <em>thundering herd</em> (todos los clientes pegan en sincronía).
          <br/><br/>
          <strong>Exponential Backoff:</strong> cada intento espera el doble que el anterior.
          Fórmula: <code>delay = base * 2^attempt</code> (con un <em>cap</em> máximo, p. ej. 30s).
          <br/>
          <code>100ms → 200ms → 400ms → 800ms → ...</code>
          <br/><br/>
          <strong>Jitter:</strong> aleatoriedad dentro del delay para <strong>desincronizar</strong> clientes.
          <br/>• <strong>Full Jitter</strong> ⭐ <code>random(0, base*2^n)</code> — la más usada (AWS).
          <br/>• <strong>Equal Jitter</strong> <code>base*2^n/2 + random(0, base*2^n/2)</code> — delay mínimo garantizado.
          <br/>• <strong>Decorrelated</strong> <code>random(base, prev*3)</code> — se adapta al historial.
          <br/><br/>
          <strong>Estrategias completas de retry:</strong>
          <br/>• <strong>Qué reintentar:</strong> ✅ errores de red, 502/503/504, 429. ❌ 400/401/403/404.
          <br/>• <strong>Idempotencia:</strong> usa <code>idempotency-key</code> (UUID del cliente) para
          operaciones con side effects.
          <br/>• <strong>maxAttempts</strong> finito — jamás retry infinito.
          <br/>• <strong>Timeout por intento</strong>, no solo global.
          <br/>• <strong>Circuit Breaker:</strong> CLOSED → OPEN → HALF-OPEN. Protege al servicio caído
          y al cliente de desperdiciar recursos.
          <br/>• <strong>Fallback:</strong> cache, valor default o encolar para retry diferido (BullMQ / SQS).
          <br/>• <strong>Bulkhead:</strong> aísla pools de recursos por dependencia.
          <br/><br/>
          <strong>En una línea:</strong> <em>Timeout</em> evita bloqueos · <em>Retry</em> supera fallos
          transitorios · <em>Backoff</em> no satura · <em>Jitter</em> desincroniza · <em>Circuit Breaker</em>
          protege · <em>Fallback</em> degrada con gracia · <em>Idempotency-key</em> hace los retries seguros.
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
            <p className={styles.sidebarSubtitle}>Retry + Jitter + Circuit Breaker</p>

            <div className={styles.tabs}>
              {NEST_SNIPPETS.map(snip => (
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
                📚 <strong>Referencia:</strong>{' '}
                <a
                  href="https://github.com/SocketSomeone/nestjs-resilience"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: '#a9d0ff', textDecoration: 'underline' }}
                >
                  SocketSomeone/nestjs-resilience
                </a>
                <br />
                🧩 Otras: <code>cockatiel</code>, <code>opossum</code> (Hystrix-style).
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
