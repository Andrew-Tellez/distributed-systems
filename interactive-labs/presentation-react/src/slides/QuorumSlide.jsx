import { useRef, useState } from 'react'
import anime from 'animejs'
import AnimationStage from '../components/AnimationStage'
import { BadBox, GoodBox, InfoBox } from '../components/InfoBox'
import styles from './QuorumSlide.module.css'

const QUORUM_SNIPPETS = [
  {
    id: 'etcd-k8s',
    label: 'etcd-cluster.yaml',
    desc: 'etcd de 5 réplicas en Kubernetes',
    code: `# StatefulSet de etcd con quórum (N=5, Q=3)
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: etcd
  namespace: coordination
spec:
  serviceName: etcd
  replicas: 5              # número IMPAR
  podManagementPolicy: Parallel
  selector:
    matchLabels: { app: etcd }
  template:
    metadata:
      labels: { app: etcd }
    spec:
      # Distribuir pods entre zonas
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
          labelSelector:
            matchLabels: { app: etcd }
      containers:
        - name: etcd
          image: quay.io/coreos/etcd:v3.5.12
          ports:
            - { name: client, containerPort: 2379 }
            - { name: peer,   containerPort: 2380 }
          command:
            - etcd
            - --name=$(HOSTNAME)
            - --data-dir=/var/run/etcd
            - --initial-cluster-token=cluster-1
            - --initial-cluster-state=new
            - --initial-cluster=etcd-0=http://etcd-0:2380,etcd-1=http://etcd-1:2380,etcd-2=http://etcd-2:2380,etcd-3=http://etcd-3:2380,etcd-4=http://etcd-4:2380
            - --listen-peer-urls=http://0.0.0.0:2380
            - --listen-client-urls=http://0.0.0.0:2379
            - --advertise-client-urls=http://$(HOSTNAME):2379
          volumeMounts:
            - { name: data, mountPath: /var/run/etcd }
  volumeClaimTemplates:
    - metadata: { name: data }
      spec:
        accessModes: ["ReadWriteOnce"]
        resources: { requests: { storage: 10Gi } }

# Quórum = ⌊5/2⌋+1 = 3
# Tolera 2 nodos caídos sin perder disponibilidad.`,
  },
  {
    id: 'compose',
    label: 'docker-compose.yml',
    desc: 'Cluster Raft local para dev/pruebas',
    code: `# 3 nodos etcd con Raft — tolera 1 caída
services:
  etcd1:
    image: quay.io/coreos/etcd:v3.5.12
    command: >
      etcd --name etcd1
      --data-dir=/etcd-data
      --advertise-client-urls=http://etcd1:2379
      --listen-client-urls=http://0.0.0.0:2379
      --initial-advertise-peer-urls=http://etcd1:2380
      --listen-peer-urls=http://0.0.0.0:2380
      --initial-cluster-token=dev-cluster
      --initial-cluster=etcd1=http://etcd1:2380,etcd2=http://etcd2:2380,etcd3=http://etcd3:2380
      --initial-cluster-state=new
    volumes: [ "etcd1-data:/etcd-data" ]
    networks: [ coord ]

  etcd2:
    image: quay.io/coreos/etcd:v3.5.12
    command: >
      etcd --name etcd2
      --data-dir=/etcd-data
      --advertise-client-urls=http://etcd2:2379
      --listen-client-urls=http://0.0.0.0:2379
      --initial-advertise-peer-urls=http://etcd2:2380
      --listen-peer-urls=http://0.0.0.0:2380
      --initial-cluster-token=dev-cluster
      --initial-cluster=etcd1=http://etcd1:2380,etcd2=http://etcd2:2380,etcd3=http://etcd3:2380
      --initial-cluster-state=new
    volumes: [ "etcd2-data:/etcd-data" ]
    networks: [ coord ]

  etcd3:
    image: quay.io/coreos/etcd:v3.5.12
    command: >
      etcd --name etcd3
      --data-dir=/etcd-data
      --advertise-client-urls=http://etcd3:2379
      --listen-client-urls=http://0.0.0.0:2379
      --initial-advertise-peer-urls=http://etcd3:2380
      --listen-peer-urls=http://0.0.0.0:2380
      --initial-cluster-token=dev-cluster
      --initial-cluster=etcd1=http://etcd1:2380,etcd2=http://etcd2:2380,etcd3=http://etcd3:2380
      --initial-cluster-state=new
    volumes: [ "etcd3-data:/etcd-data" ]
    networks: [ coord ]

volumes:
  etcd1-data: {}
  etcd2-data: {}
  etcd3-data: {}

networks:
  coord: {}`,
  },
  {
    id: 'leader-election',
    label: 'leader-election.service.ts',
    desc: 'Elección de líder vía etcd (NestJS)',
    code: `import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common'
import { Etcd3, Lease } from 'etcd3'

@Injectable()
export class LeaderElectionService
  implements OnModuleInit, OnModuleDestroy {

  private readonly logger = new Logger(
    LeaderElectionService.name,
  )
  private client = new Etcd3({
    hosts: [
      'http://etcd1:2379',
      'http://etcd2:2379',
      'http://etcd3:2379',
    ],
  })
  private lease?: Lease
  private isLeader = false

  constructor(
    private readonly nodeId = process.env.POD_NAME!,
  ) {}

  async onModuleInit() {
    this.lease = this.client.lease(10) // 10s TTL

    // Renueva el lease automáticamente
    this.lease.on('lost', () => {
      this.logger.warn('Lease lost — no soy líder')
      this.isLeader = false
    })

    // Intenta ganar la elección
    await this.campaign()
  }

  private async campaign() {
    const key = '/service/leader'
    // if not exists → CAS atómico (quórum Raft)
    const result = await this.client
      .if(key, 'Create', '==', 0)
      .then(
        this.client.put(key)
          .value(this.nodeId)
          .lease(this.lease!),
      )
      .commit()

    if (result.succeeded) {
      this.isLeader = true
      this.logger.log(
        \`\${this.nodeId} ELECTO líder\`,
      )
    } else {
      // Observa al líder actual; si cae, reintenta
      const watcher = await this.client
        .watch().key(key).create()
      watcher.on('delete', () => this.campaign())
    }
  }

  get leader(): boolean {
    return this.isLeader
  }

  async onModuleDestroy() {
    await this.lease?.revoke()
  }
}`,
  },
  {
    id: 'dynamo',
    label: 'dynamo-quorum.ts',
    desc: 'Quórum R+W > N estilo Dynamo',
    code: `/**
 * Dynamo-style: en lugar de elegir UN líder,
 * cada read/write consulta a varias réplicas.
 * Consistencia si R + W > N.
 */
interface Replica {
  id: string
  read: (k: string) => Promise<Value>
  write: (k: string, v: Value) => Promise<void>
}

export class QuorumStore {
  constructor(
    private replicas: Replica[], // N = replicas.length
    private W: number,           // writes a confirmar
    private R: number,           // reads a leer
  ) {
    const N = replicas.length
    if (W + R <= N) {
      throw new Error(
        \`R+W debe ser > N — \` +
        \`actual: \${R}+\${W} <= \${N}\`,
      )
    }
  }

  async write(key: string, value: Value) {
    // Escribe a TODAS en paralelo
    const results = await Promise.allSettled(
      this.replicas.map(r => r.write(key, value)),
    )
    const ok = results.filter(
      r => r.status === 'fulfilled',
    ).length
    if (ok < this.W) {
      throw new Error(
        \`Quórum write no alcanzado \` +
        \`(\${ok}/\${this.W})\`,
      )
    }
  }

  async read(key: string): Promise<Value> {
    const results = await Promise.allSettled(
      this.replicas.map(r => r.read(key)),
    )
    const values = results
      .filter(r => r.status === 'fulfilled')
      .map(r => (r as any).value)

    if (values.length < this.R) {
      throw new Error('Quórum read no alcanzado')
    }

    // Reconciliación: quedarse con la versión
    // más reciente (vector clock / HLC)
    return resolveLatest(values)
  }
}

// Config típica N=3, W=2, R=2 → 2+2 > 3 ✓`,
  },
]

// Pentagon positions
const CENTER = { x: 400, y: 190 }
const RADIUS = 130
const NODES = [0, 1, 2, 3, 4].map(i => {
  const angle = (i / 5) * Math.PI * 2 - Math.PI / 2
  return {
    x: CENTER.x + Math.cos(angle) * RADIUS,
    y: CENTER.y + Math.sin(angle) * RADIUS,
    label: `N${i + 1}`,
  }
})

function getEdges() {
  const edges = []
  for (let i = 0; i < 5; i++) {
    for (let j = i + 1; j < 5; j++) {
      edges.push([i, j])
    }
  }
  return edges
}

export default function QuorumSlide() {
  const svgRef = useRef(null)
  const [activeTab, setActiveTab] = useState('etcd-k8s')
  const [collapsed, setCollapsed] = useState(false)
  const active = QUORUM_SNIPPETS.find(s => s.id === activeTab)

  function handlePlay(done) {
    const svg = svgRef.current
    if (!svg) return
    svg.querySelectorAll('.q-anim').forEach(el => { el.style.opacity = '0' })
    // Reset node colors
    svg.querySelectorAll('.q-node-circle').forEach(c => {
      c.setAttribute('stroke', 'var(--accent)')
      c.setAttribute('stroke-width', '1.5')
    })

    const tl = anime.timeline({ easing: 'easeOutQuad', complete: done })

    // Phase 1: Vote pulse from center
    tl.add({
      targets: '#q-pulse',
      opacity: [0.6, 0],
      r: [10, 160],
      duration: 800,
      easing: 'easeOutCubic',
    })
    .add({
      targets: '#q-vote-label',
      opacity: [0, 1],
      scale: [0.7, 1],
      duration: 400,
    }, '-=600')
    .add({
      targets: '#q-vote-label',
      opacity: 0,
      duration: 300,
      delay: 300,
    })

    // Phase 2: Votes arrive one by one
    const voteResults = [true, true, true, false, false]
    const voteDelays = [0, 300, 500, 800, 1000]

    voteResults.forEach((yes, i) => {
      tl.add({
        targets: `#q-vote-${i}`,
        opacity: [0, 1],
        scale: [0, 1.4, 1],
        duration: 500,
        easing: 'easeOutElastic(1, .5)',
        begin: () => {
          const circle = svg.querySelector(`#q-circle-${i}`)
          if (circle) {
            circle.setAttribute('stroke', yes ? 'var(--green)' : 'var(--red)')
            circle.setAttribute('stroke-width', '2.5')
          }
        },
      }, `-=${i === 0 ? 0 : 800 - voteDelays[i] + voteDelays[i - 1]}`)

      // Quorum reached at vote 3
      if (i === 2) {
        tl.add({
          targets: '#q-quorum',
          opacity: [0, 1],
          scale: [0.7, 1],
          duration: 500,
          easing: 'easeOutBack',
        })
      }
    })

    // Phase 3: Green triangle connecting majority
    .add({
      targets: '.q-majority-edge',
      strokeDashoffset: [anime.setDashoffset, 0],
      opacity: [0, 0.7],
      duration: 600,
      delay: anime.stagger(100),
    }, '+=300')
    // Glow
    .add({
      targets: '#q-triangle-glow',
      opacity: [0, 0.15, 0.08],
      duration: 800,
    }, '-=400')
    // Fade minority
    .add({
      targets: '#q-node-3, #q-node-4',
      opacity: [1, 0.25],
      duration: 600,
    })
    // Formula
    .add({
      targets: '#q-formula',
      opacity: [0, 1],
      translateY: [10, 0],
      duration: 500,
    })
  }

  const edges = getEdges()
  const majorityEdges = [[0, 1], [1, 2], [0, 2]]

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
      <h2 className={styles.slideTitle}>La Mayoría Decide: Quórum</h2>
      <p className={styles.concept}>
        Un nodo individual no puede decidir la verdad del sistema. Solo la mayoría (quórum)
        puede tomar decisiones autoritativas. Con N=5 nodos, necesitas 3 votos.
      </p>

      <AnimationStage onPlay={handlePlay} height={380}>
        <svg ref={svgRef} viewBox="0 0 800 380">
          <defs>
            <filter id="qGlow">
              <feGaussianBlur stdDeviation="4" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Pulse from center */}
          <circle id="q-pulse" className="q-anim" cx={CENTER.x} cy={CENTER.y} r="10" fill="none" stroke="var(--accent)" strokeWidth="2" style={{ opacity: 0 }}/>
          <text id="q-vote-label" className="q-anim" x={CENTER.x} y={CENTER.y + 5} textAnchor="middle" fill="var(--accent)" fontSize="13" fontWeight="700" style={{ opacity: 0 }}>VOTE REQUEST</text>

          {/* Background edges */}
          {edges.map(([i, j], idx) => (
            <line key={idx}
              x1={NODES[i].x} y1={NODES[i].y}
              x2={NODES[j].x} y2={NODES[j].y}
              stroke="var(--border)" strokeWidth="1" opacity="0.3"
            />
          ))}

          {/* Majority triangle edges */}
          {majorityEdges.map(([i, j], idx) => (
            <line key={`m-${idx}`} className="q-majority-edge q-anim"
              x1={NODES[i].x} y1={NODES[i].y}
              x2={NODES[j].x} y2={NODES[j].y}
              stroke="var(--green)" strokeWidth="3" strokeDasharray="400"
              filter="url(#qGlow)" style={{ opacity: 0 }}
            />
          ))}

          {/* Triangle glow fill */}
          <polygon id="q-triangle-glow" className="q-anim"
            points={`${NODES[0].x},${NODES[0].y} ${NODES[1].x},${NODES[1].y} ${NODES[2].x},${NODES[2].y}`}
            fill="var(--green)" style={{ opacity: 0 }}
          />

          {/* Nodes */}
          {NODES.map((node, i) => (
            <g key={i} id={`q-node-${i}`}>
              <circle id={`q-circle-${i}`} className="q-node-circle"
                cx={node.x} cy={node.y} r="32"
                fill="var(--bg-card)" stroke="var(--accent)" strokeWidth="1.5"
              />
              <text x={node.x} y={node.y + 5} textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">{node.label}</text>
            </g>
          ))}

          {/* Vote indicators */}
          {NODES.map((node, i) => {
            const yes = i < 3
            return (
              <text key={i} id={`q-vote-${i}`} className="q-anim"
                x={node.x + (i === 0 ? 0 : i < 3 ? 20 : -20) * (i === 0 ? 0 : 1)}
                y={node.y - 38}
                textAnchor="middle"
                fill={yes ? 'var(--green)' : 'var(--red)'}
                fontSize="22" fontWeight="700"
                style={{ opacity: 0, transformOrigin: `${node.x}px ${node.y - 38}px` }}
              >
                {yes ? '✓' : '✗'}
              </text>
            )
          })}

          {/* Quorum text */}
          <g id="q-quorum" className="q-anim" style={{ opacity: 0, transformOrigin: `${CENTER.x}px ${CENTER.y}px` }}>
            <rect x={CENTER.x - 75} y={CENTER.y - 16} width="150" height="32" rx="8" fill="rgba(0,255,148,0.1)" stroke="var(--green)" strokeWidth="1.5"/>
            <text x={CENTER.x} y={CENTER.y + 5} textAnchor="middle" fill="var(--green)" fontSize="15" fontWeight="700">QUORUM 3/5</text>
          </g>

          {/* Formula */}
          <text id="q-formula" className="q-anim" x={CENTER.x} y="370" textAnchor="middle" fill="var(--text-dim)" fontSize="13" fontFamily="JetBrains Mono, monospace" style={{ opacity: 0 }}>
            Mayoría = ⌊N/2⌋ + 1 = 3 nodos
          </text>
        </svg>
      </AnimationStage>

      <div className={styles.explanations}>
        <BadBox><strong>Auto-declaración:</strong> Un nodo se declara líder a sí mismo. Si pierde conexión con el cluster pero no crashea → dos líderes → split brain.</BadBox>
        <GoodBox><strong>Quórum:</strong> Solo la mayoría puede elegir líder. Con N=5, una partición de 2 nodos NO puede aceptar escrituras (2 &lt; 3). Split brain imposible por diseño.</GoodBox>
        <InfoBox>
          🧠 <strong>Reglas clave:</strong>
          <br/>• Siempre usa <strong>N impar</strong> (3, 5, 7) — con N par ambas mitades pueden perder quórum.
          <br/>• <strong>Tolerancia a fallas</strong> = <code>⌊N/2⌋</code>. N=3 tolera 1; N=5 tolera 2; N=7 tolera 3.
          <br/>• <strong>Dynamo-style</strong>: en lugar de elegir líder, lee/escribe a varias réplicas.
          Consistencia garantizada si <code>R + W &gt; N</code> (típico: N=3, R=2, W=2).
          <br/>• Distribuye nodos entre <strong>zonas de disponibilidad</strong>
          (topologySpreadConstraints en K8s) para sobrevivir caídas de AZ.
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
              <span className={styles.sidebarTitle}>Infraestructura + NestJS</span>
            </div>
            <p className={styles.sidebarSubtitle}>etcd, Raft y quórum R+W &gt; N</p>

            <div className={styles.tabs}>
              {QUORUM_SNIPPETS.map(snip => (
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
                🏗 <strong>Sistemas reales basados en quórum:</strong>{' '}
                <code>etcd</code>, <code>Consul</code>, <code>ZooKeeper</code>,{' '}
                <code>CockroachDB</code>, <code>MongoDB</code> replica sets,{' '}
                <code>Cassandra</code> (Dynamo-style), <code>Kafka KRaft</code>.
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
