import { useRef } from 'react'
import anime from 'animejs'
import AnimationStage from '../components/AnimationStage'
import { useState } from 'react'
import { BadBox, GoodBox, InfoBox } from '../components/InfoBox'

const FENCING_SNIPPETS = [
  {
    id: 'lease',
    label: 'lease.service.ts',
    desc: 'Lease con token monótono (Redis)',
    code: `import { Injectable } from '@nestjs/common'
import { Redis } from 'ioredis'

export interface Lease {
  owner: string
  token: number       // fencing token
  expiresAt: number
}

@Injectable()
export class LeaseService {
  constructor(private redis: Redis) {}

  /**
   * Adquiere un lease y devuelve un fencing token
   * monótono creciente. INCR es atómico en Redis.
   */
  async acquire(
    resource: string,
    owner: string,
    ttlMs = 10_000,
  ): Promise<Lease | null> {
    const lockKey = \`lock:\${resource}\`
    const counterKey = \`lock:\${resource}:token\`

    // SET NX con TTL — solo si no hay lease vigente
    const ok = await this.redis.set(
      lockKey,
      owner,
      'PX',
      ttlMs,
      'NX',
    )
    if (!ok) return null

    // Token monótono GLOBAL por recurso
    const token = await this.redis.incr(counterKey)
    return {
      owner,
      token,
      expiresAt: Date.now() + ttlMs,
    }
  }

  async release(resource: string, owner: string) {
    // Release seguro: solo si el dueño es quien libera
    const lua = \`
      if redis.call('get', KEYS[1]) == ARGV[1] then
        return redis.call('del', KEYS[1])
      else
        return 0
      end
    \`
    await this.redis.eval(
      lua,
      1,
      \`lock:\${resource}\`,
      owner,
    )
  }
}`,
  },
  {
    id: 'storage',
    label: 'fenced-storage.service.ts',
    desc: 'Storage que rechaza tokens viejos',
    code: `import {
  Injectable,
  ForbiddenException,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Resource } from './resource.entity'

/**
 * El storage es la última línea de defensa.
 * Guarda el token más alto visto por recurso y
 * rechaza cualquier escritura con token menor.
 */
@Injectable()
export class FencedStorageService {
  constructor(
    @InjectRepository(Resource)
    private repo: Repository<Resource>,
  ) {}

  async write(
    resourceId: string,
    data: unknown,
    token: number,
  ): Promise<void> {
    // UPDATE atómico con guardia de token
    const result = await this.repo
      .createQueryBuilder()
      .update(Resource)
      .set({
        data,
        lastToken: token,
        updatedAt: () => 'NOW()',
      })
      .where('id = :id', { id: resourceId })
      .andWhere('last_token < :token', { token })
      .execute()

    if (result.affected === 0) {
      // El token es menor o igual al último visto:
      // es un zombie con lease expirado.
      throw new ForbiddenException(
        \`Fencing rejected: token \${token} \` +
        \`<= lastToken stored\`,
      )
    }
  }
}`,
  },
  {
    id: 'leader',
    label: 'leader.service.ts',
    desc: 'Líder que siempre incluye su token',
    code: `import { Injectable, Logger } from '@nestjs/common'
import { LeaseService, Lease } from './lease.service'
import { FencedStorageService } from './fenced-storage.service'

@Injectable()
export class LeaderService {
  private readonly logger = new Logger(LeaderService.name)
  private lease: Lease | null = null

  constructor(
    private leases: LeaseService,
    private storage: FencedStorageService,
  ) {}

  async becomeLeader(
    resource: string,
    nodeId: string,
  ): Promise<boolean> {
    this.lease = await this.leases.acquire(
      resource,
      nodeId,
    )
    if (!this.lease) {
      this.logger.warn(\`\${nodeId} no pudo tomar lease\`)
      return false
    }
    this.logger.log(
      \`\${nodeId} es líder — token=\${this.lease.token}\`,
    )
    return true
  }

  async write(resourceId: string, data: unknown) {
    if (!this.lease) {
      throw new Error('Not leader')
    }

    // ⚠ entre este check y el write puede ocurrir
    // un GC pause — por eso el token viaja hasta
    // el storage, que valida server-side.
    try {
      await this.storage.write(
        resourceId,
        data,
        this.lease.token,
      )
    } catch (err) {
      // Zombie detectado: storage rechazó token viejo
      this.logger.error(
        \`Zombie write rechazado — ya no soy líder\`,
      )
      this.lease = null
      throw err
    }
  }
}`,
  },
  {
    id: 'guard',
    label: 'fencing.guard.ts',
    desc: 'Guard HTTP que valida el token',
    code: `import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common'
import { Redis } from 'ioredis'

/**
 * Guard para endpoints que sólo puede invocar
 * el nodo líder. El header X-Fencing-Token debe
 * ser >= al último token visto.
 */
@Injectable()
export class FencingGuard implements CanActivate {
  constructor(private redis: Redis) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest()
    const resource = req.params.resource
    const raw = req.headers['x-fencing-token']
    const token = Number(raw)

    if (!Number.isInteger(token)) {
      throw new ForbiddenException('Missing token')
    }

    const key = \`lock:\${resource}:highest\`
    const highest = Number(
      (await this.redis.get(key)) ?? 0,
    )

    if (token < highest) {
      throw new ForbiddenException(
        \`Stale token \${token} < \${highest}\`,
      )
    }

    // SET solo si es mayor (atómico por Lua)
    const lua = \`
      local cur = tonumber(redis.call('get', KEYS[1]) or 0)
      if tonumber(ARGV[1]) >= cur then
        redis.call('set', KEYS[1], ARGV[1])
        return 1
      end
      return 0
    \`
    await this.redis.eval(lua, 1, key, token)
    return true
  }
}

// Uso:
// @UseGuards(FencingGuard)
// @Post('resources/:resource/write')
// write(@Headers('x-fencing-token') t: string) {}`,
  },
]
import styles from './ProcessPausesSlide.module.css'

export default function ProcessPausesSlide() {
  const svgRef = useRef(null)
  const [activeTab, setActiveTab] = useState('lease')
  const [collapsed, setCollapsed] = useState(false)
  const active = FENCING_SNIPPETS.find(s => s.id === activeTab)

  function handlePlay(done) {
    const svg = svgRef.current
    if (!svg) return
    svg.querySelectorAll('.pp-anim').forEach(el => { el.style.opacity = '0' })
    svg.querySelector('#pp-highest').textContent = 'highest: 0'

    const tl = anime.timeline({ easing: 'easeOutQuad', complete: done })

    // Phase 1: Node A gets token
    tl.add({
      targets: '#pp-tokenA',
      opacity: [0, 1],
      scale: [0.5, 1],
      duration: 500,
      easing: 'easeOutElastic(1, .5)',
    })
    .add({
      targets: '#pp-nodeA-border',
      stroke: ['var(--accent)', 'var(--green)'],
      duration: 400,
    })
    .add({ duration: 400 })

    // Phase 2: GC Pause
    .add({
      targets: '#pp-gc-overlay',
      opacity: [0, 0.5],
      duration: 800,
    })
    .add({
      targets: '#pp-gc-text',
      opacity: [0, 1],
      scale: [0.8, 1],
      duration: 400,
    }, '-=400')
    // Scanlines
    .add({
      targets: '.pp-scanline',
      opacity: [0, 0.3],
      duration: 300,
      delay: anime.stagger(60),
    }, '-=400')
    // Node A border turns red
    .add({
      targets: '#pp-nodeA-border',
      stroke: ['var(--green)', 'var(--red)'],
      duration: 500,
    })
    // Timer
    .add({
      targets: '#pp-timer',
      opacity: [0, 1],
      duration: 300,
    })
    // Token flickering
    .add({
      targets: '#pp-tokenA',
      opacity: [1, 0.3, 1, 0.2, 0.8, 0.2],
      duration: 1200,
    })
    .add({ duration: 400 })

    // Phase 3: Node B takes over
    .add({
      targets: '#pp-nodeB-border',
      stroke: ['var(--accent)', 'var(--green)'],
      strokeWidth: [1.5, 2.5],
      duration: 400,
    })
    .add({
      targets: '#pp-nodeB-glow',
      opacity: [0, 0.5, 0],
      r: [55, 70],
      duration: 800,
    }, '-=400')
    .add({
      targets: '#pp-tokenB',
      opacity: [0, 1],
      scale: [0.5, 1],
      duration: 500,
      easing: 'easeOutElastic(1, .5)',
    })
    // B writes to storage
    .add({
      targets: '#pp-arrow-b',
      strokeDashoffset: [anime.setDashoffset, 0],
      opacity: [0, 1],
      duration: 600,
    })
    // Traveling dot on arrow
    .add({
      targets: '#pp-dot-b',
      opacity: [0, 1],
      cy: [140, 300],
      cx: [650, 430],
      duration: 500,
    }, '-=400')
    .add({
      targets: '#pp-dot-b',
      opacity: 0,
      duration: 200,
    })
    // Storage updates
    .add({
      targets: '#pp-storage-flash',
      opacity: [0, 0.4, 0],
      duration: 500,
      begin: () => {
        svg.querySelector('#pp-highest').textContent = 'highest: 34'
      }
    })
    .add({
      targets: '#pp-statusB',
      opacity: [0, 1],
      duration: 400,
    })

    // Phase 4: Zombie A wakes up
    .add({
      targets: '#pp-gc-overlay, .pp-scanline',
      opacity: 0,
      duration: 400,
      delay: 500,
    })
    .add({
      targets: '#pp-gc-text, #pp-timer',
      opacity: 0,
      duration: 300,
    }, '-=400')
    // A blinks
    .add({
      targets: '#pp-nodeA-label',
      opacity: [0, 1, 0, 1],
      duration: 600,
    })
    // A tries to write
    .add({
      targets: '#pp-arrow-a',
      strokeDashoffset: [anime.setDashoffset, 0],
      opacity: [0, 0.8],
      duration: 500,
    })
    // Shield blocks
    .add({
      targets: '#pp-shield',
      opacity: [0, 1],
      scale: [0.5, 1],
      duration: 400,
      easing: 'easeOutElastic(1, .6)',
    })
    // Storage shakes + red flash
    .add({
      targets: '#pp-storage-border',
      stroke: ['var(--green)', 'var(--red)', 'var(--green)'],
      duration: 500,
    })
    .add({
      targets: '#pp-storage',
      translateX: [-3, 3, -2, 2, 0],
      duration: 400,
    }, '-=500')
    .add({
      targets: '#pp-statusA',
      opacity: [0, 1],
      scale: [0.8, 1],
      duration: 400,
    })
    // A dims out
    .add({
      targets: '#pp-nodeA-border',
      stroke: 'var(--text-dim)',
      opacity: 0.4,
      duration: 500,
    })

    // Phase 5: Result
    .add({
      targets: '#pp-result',
      opacity: [0, 1],
      scale: [0.8, 1],
      duration: 500,
      easing: 'easeOutElastic(1, .5)',
    })
    .add({
      targets: '#pp-result-glow',
      opacity: [0, 0.3, 0],
      duration: 1000,
    })
  }

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
      <h2 className={styles.slideTitle}>Process Pauses & Fencing Tokens</h2>
      <p className={styles.concept}>
        Un GC pause puede congelar un proceso por segundos. Su lease expira, otro nodo toma el liderazgo,
        y cuando el zombie se despierta intenta escribir datos — los fencing tokens lo impiden.
      </p>

      <AnimationStage onPlay={handlePlay} height={420}>
        <svg ref={svgRef} viewBox="0 0 800 420">
          <defs>
            <filter id="ppGlow">
              <feGaussianBlur stdDeviation="4" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Node A */}
          <rect id="pp-nodeA-border" x="70" y="60" width="130" height="55" rx="10" fill="var(--bg-card)" stroke="var(--accent)" strokeWidth="1.5"/>
          <text id="pp-nodeA-label" x="135" y="92" textAnchor="middle" fill="var(--accent)" fontSize="13" fontWeight="600">Node A</text>
          <g id="pp-tokenA" className="pp-anim" style={{ opacity: 0, transformOrigin: '135px 135px' }}>
            <rect x="105" y="122" width="60" height="22" rx="5" fill="var(--bg-elevated)" stroke="var(--yellow)" strokeWidth="1.5"/>
            <text x="135" y="137" textAnchor="middle" fill="var(--yellow)" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">token=33</text>
          </g>

          {/* GC overlay */}
          <rect id="pp-gc-overlay" className="pp-anim" x="65" y="55" width="140" height="65" rx="10" fill="var(--red)" style={{ opacity: 0 }}/>
          {[0,1,2,3,4,5].map(i => (
            <rect key={i} className="pp-scanline pp-anim" x="65" y={58 + i * 11} width="140" height="2" fill="white" style={{ opacity: 0 }}/>
          ))}
          <text id="pp-gc-text" className="pp-anim" x="135" y="92" textAnchor="middle" fill="white" fontSize="15" fontWeight="800" style={{ opacity: 0 }}>GC PAUSE</text>
          <text id="pp-timer" className="pp-anim" x="135" y="170" textAnchor="middle" fill="var(--red)" fontSize="11" style={{ opacity: 0 }}>⏱ 1s... 3s... 5s...</text>

          {/* Node B */}
          <rect id="pp-nodeB-border" x="600" y="60" width="130" height="55" rx="10" fill="var(--bg-card)" stroke="var(--accent)" strokeWidth="1.5"/>
          <circle id="pp-nodeB-glow" cx="665" cy="87" r="55" fill="none" stroke="var(--green)" strokeWidth="2" opacity="0" className="pp-anim"/>
          <text x="665" y="92" textAnchor="middle" fill="var(--accent)" fontSize="13" fontWeight="600">Node B</text>
          <g id="pp-tokenB" className="pp-anim" style={{ opacity: 0, transformOrigin: '665px 135px' }}>
            <rect x="635" y="122" width="60" height="22" rx="5" fill="var(--bg-elevated)" stroke="var(--yellow)" strokeWidth="1.5"/>
            <text x="665" y="137" textAnchor="middle" fill="var(--yellow)" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">token=34</text>
          </g>

          {/* Fenced Storage */}
          <g id="pp-storage">
            <rect id="pp-storage-border" x="310" y="300" width="180" height="55" rx="12" fill="var(--bg-card)" stroke="var(--green)" strokeWidth="2"/>
            <rect id="pp-storage-flash" className="pp-anim" x="308" y="298" width="184" height="59" rx="13" fill="var(--green)" style={{ opacity: 0 }}/>
            <text x="400" y="322" textAnchor="middle" fill="var(--green)" fontSize="12" fontWeight="600">Fenced Storage</text>
            <text id="pp-highest" x="400" y="342" textAnchor="middle" fill="var(--yellow)" fontSize="11" fontFamily="JetBrains Mono, monospace">highest: 0</text>
          </g>

          {/* Arrows */}
          <line id="pp-arrow-b" className="pp-anim" x1="650" y1="115" x2="430" y2="300" stroke="var(--green)" strokeWidth="2" strokeDasharray="300" style={{ opacity: 0 }}/>
          <circle id="pp-dot-b" className="pp-anim" cx="650" cy="140" r="4" fill="var(--green)" filter="url(#ppGlow)" style={{ opacity: 0 }}/>
          <line id="pp-arrow-a" className="pp-anim" x1="150" y1="115" x2="370" y2="300" stroke="var(--red)" strokeWidth="2" strokeDasharray="300" style={{ opacity: 0 }}/>

          {/* Shield (blocks zombie write) */}
          <g id="pp-shield" className="pp-anim" style={{ opacity: 0, transformOrigin: '300px 240px' }}>
            <circle cx="300" cy="240" r="22" fill="rgba(255,68,102,0.15)" stroke="var(--red)" strokeWidth="2.5"/>
            <text x="300" y="246" textAnchor="middle" fill="var(--red)" fontSize="18" fontWeight="800">✗</text>
          </g>

          {/* Status */}
          <g id="pp-statusB" className="pp-anim" style={{ opacity: 0 }}>
            <text x="560" y="250" fill="var(--green)" fontSize="12" fontWeight="600">✓ ACCEPTED (34)</text>
          </g>
          <g id="pp-statusA" className="pp-anim" style={{ opacity: 0, transformOrigin: '200px 250px' }}>
            <text x="100" y="250" fill="var(--red)" fontSize="12" fontWeight="600">✗ REJECTED (33 &lt; 34)</text>
          </g>

          {/* Result */}
          <g id="pp-result" className="pp-anim" style={{ opacity: 0, transformOrigin: '400px 395px' }}>
            <rect x="250" y="376" width="300" height="34" rx="8" fill="rgba(0,255,148,0.08)" stroke="var(--green)" strokeWidth="1.5"/>
            <text x="400" y="398" textAnchor="middle" fill="var(--green)" fontSize="13" fontWeight="700">🛡 Datos protegidos por fencing token</text>
          </g>
          <rect id="pp-result-glow" className="pp-anim" x="248" y="374" width="304" height="38" rx="9" fill="none" stroke="var(--green)" strokeWidth="3" style={{ opacity: 0 }}/>
        </svg>
      </AnimationStage>

      <div className={styles.explanations}>
        <BadBox><strong>Sin fencing:</strong> Un lease temporal no protege contra GC pauses. El zombie se despierta creyendo que es líder y corrompe datos.</BadBox>
        <GoodBox><strong>Con fencing:</strong> El STORAGE valida tokens monótonos. Cualquier escritura con token menor al último visto se rechaza automáticamente.</GoodBox>
        <InfoBox>
          🦁 <strong>¿Por qué ZooKeeper lo hace nativo?</strong>
          <br/>
          Cada cambio en ZK recibe un <code>zxid</code> (64 bits) generado por consenso <strong>ZAB</strong>:
          <br/>• <strong>32 bits altos</strong> = <em>epoch</em> (sube en cada elección de líder)
          <br/>• <strong>32 bits bajos</strong> = contador dentro del epoch
          <br/>Es monótono, único y no se repite ni tras crashes.
          <br/><br/>
          <strong>Patrón de lock:</strong> creas un znode efímero secuencial <code>/lock/req-</code> →
          ZK devuelve <code>/lock/req-0000000034</code>. El <code>34</code> <em>es</em> el fencing token.
          Si eres el número más bajo, tienes el lock. Si tu sesión muere (GC pause &gt; timeout),
          el znode efímero desaparece solo y otro cliente entra con <code>35</code>.
          <br/><br/>
          <strong>⚠ Importante:</strong> ZK te <em>da</em> el token, pero el <strong>storage sigue siendo quien debe validarlo</strong>.
          Equivalentes: etcd → <code>ModRevision</code>, Chubby → <em>sequencer</em> explícito.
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
            <p className={styles.sidebarSubtitle}>Lease + Fencing Token + Storage validation</p>

            <div className={styles.tabs}>
              {FENCING_SNIPPETS.map(snip => (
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
                📚 <strong>Referencias:</strong>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  <li>
                    <a
                      href="https://towardsdev.com/implementing-distributed-locks-correctly-5a35179422a6"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#a9d0ff', textDecoration: 'underline' }}
                    >
                      Implementing Distributed Locks Correctly — towardsdev.com
                    </a>
                  </li>
                  <li>
                    <a
                      href="https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#a9d0ff', textDecoration: 'underline' }}
                    >
                      How to do Distributed Locking — Martin Kleppmann
                    </a>
                  </li>
                </ul>
                <br />
                🧠 <strong>Clave:</strong> el token debe validarse en el storage,
                no en el cliente. ZooKeeper (<code>zxid</code>), etcd (<code>ModRevision</code>)
                y Chubby ya lo hacen nativo.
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
