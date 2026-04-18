import { useEffect, useRef, useState, useMemo } from 'react'
import anime from 'animejs'
import styles from './TitleSlide.module.css'

const NUM_NODES = 14
const VIEW_W = 1200
const VIEW_H = 600
const EDGE_THRESHOLD = 260

const NODE_LABELS = [
  'api-gw', 'auth', 'users', 'orders', 'payments',
  'inventory', 'shipping', 'notify', 'search', 'cache',
  'events', 'analytics', 'admin', 'logs',
]

function randomNodes() {
  return Array.from({ length: NUM_NODES }, (_, i) => {
    const angle = (i / NUM_NODES) * Math.PI * 2 + 0.3
    return {
      id: i,
      label: NODE_LABELS[i % NODE_LABELS.length],
      x: VIEW_W / 2 + Math.cos(angle) * (300 + Math.random() * 80),
      y: VIEW_H / 2 + Math.sin(angle) * (200 + Math.random() * 60),
      vx: 0,
      vy: 0,
      alive: true,
    }
  })
}

function computeEdges(nodes) {
  const edges = []
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dx = nodes[i].x - nodes[j].x
      const dy = nodes[i].y - nodes[j].y
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist < EDGE_THRESHOLD) edges.push({ a: i, b: j, dist })
    }
  }
  return edges
}

export default function TitleSlide({ isActive }) {
  const svgRef = useRef(null)
  const [nodes, setNodes] = useState(() => randomNodes())
  const [packets, setPackets] = useState([])
  const [hoverId, setHoverId] = useState(null)
  const [dragId, setDragId] = useState(null)
  const [partitionMode, setPartitionMode] = useState(false)
  const mousePos = useRef({ x: VIEW_W / 2, y: VIEW_H / 2 })
  const animRef = useRef(null)

  const edges = useMemo(() => computeEdges(nodes), [nodes])

  // Physics loop — nodes gently drift, attract to cursor, avoid overlap
  useEffect(() => {
    if (!isActive) return
    let raf
    const tick = () => {
      setNodes(prev => {
        const next = prev.map(n => ({ ...n }))
        const mx = mousePos.current.x
        const my = mousePos.current.y

        for (let i = 0; i < next.length; i++) {
          const n = next[i]
          if (!n.alive) continue
          if (dragId === i) continue

          // Gentle attraction toward mouse (very subtle)
          const dx = mx - n.x
          const dy = my - n.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 1
          if (dist < 220) {
            const force = (220 - dist) / 220 * 0.02
            n.vx += (dx / dist) * force
            n.vy += (dy / dist) * force
          }

          // Repulsion between nodes
          for (let j = 0; j < next.length; j++) {
            if (i === j) continue
            const o = next[j]
            const ddx = n.x - o.x
            const ddy = n.y - o.y
            const dd = Math.sqrt(ddx * ddx + ddy * ddy) || 1
            if (dd < 70) {
              const repel = (70 - dd) / 70 * 0.3
              n.vx += (ddx / dd) * repel
              n.vy += (ddy / dd) * repel
            }
          }

          // Damping
          n.vx *= 0.92
          n.vy *= 0.92

          // Integrate
          n.x += n.vx
          n.y += n.vy

          // Bounds
          n.x = Math.max(50, Math.min(VIEW_W - 50, n.x))
          n.y = Math.max(50, Math.min(VIEW_H - 50, n.y))
        }
        return next
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isActive, dragId])

  // Initial reveal animation
  useEffect(() => {
    if (!isActive || !svgRef.current) return
    anime({
      targets: svgRef.current.querySelectorAll('.t-node'),
      opacity: [0, 1],
      scale: [0, 1],
      delay: anime.stagger(50, { from: 'center' }),
      duration: 700,
      easing: 'easeOutElastic(1, .6)',
    })
  }, [isActive])

  // Periodic auto packets
  useEffect(() => {
    if (!isActive) return
    const spawn = () => {
      if (edges.length === 0) return
      const e = edges[Math.floor(Math.random() * edges.length)]
      spawnPacket(e.a, e.b, 'auto')
    }
    const id = setInterval(spawn, 900)
    return () => clearInterval(id)
  }, [isActive, edges])

  // Packet cleanup
  useEffect(() => {
    if (packets.length === 0) return
    const id = setTimeout(() => {
      setPackets(prev => prev.filter(p => Date.now() - p.born < 1400))
    }, 200)
    return () => clearTimeout(id)
  }, [packets])

  function spawnPacket(fromId, toId, kind = 'auto') {
    setPackets(prev => [
      ...prev,
      {
        id: Math.random().toString(36).slice(2),
        from: fromId,
        to: toId,
        kind,
        born: Date.now(),
      },
    ])
  }

  function handleNodeClick(i, e) {
    e.stopPropagation()
    // Click on a node → burst packets to neighbors
    const neighbors = edges
      .filter(ed => ed.a === i || ed.b === i)
      .map(ed => (ed.a === i ? ed.b : ed.a))
    neighbors.forEach(n => spawnPacket(i, n, 'burst'))
  }

  function handleNodeDoubleClick(i) {
    // Toggle node alive/dead
    setNodes(prev =>
      prev.map((n, idx) => (idx === i ? { ...n, alive: !n.alive } : n)),
    )
  }

  function handleBackgroundClick(e) {
    if (dragId !== null) return
    // Pick closest node and send a packet to another random one
    const svg = svgRef.current
    if (!svg) return
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const loc = pt.matrixTransform(svg.getScreenCTM().inverse())
    let closest = 0
    let best = Infinity
    nodes.forEach((n, i) => {
      const d = Math.hypot(n.x - loc.x, n.y - loc.y)
      if (d < best) {
        best = d
        closest = i
      }
    })
    const target = Math.floor(Math.random() * nodes.length)
    if (target !== closest) spawnPacket(closest, target, 'user')
  }

  function onNodePointerDown(i, e) {
    e.stopPropagation()
    setDragId(i)
    svgRef.current?.setPointerCapture?.(e.pointerId)
  }

  function onPointerMove(e) {
    const svg = svgRef.current
    if (!svg) return
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const loc = pt.matrixTransform(svg.getScreenCTM().inverse())
    mousePos.current = { x: loc.x, y: loc.y }

    if (dragId !== null) {
      setNodes(prev =>
        prev.map((n, idx) =>
          idx === dragId ? { ...n, x: loc.x, y: loc.y, vx: 0, vy: 0 } : n,
        ),
      )
    }
  }

  function onPointerUp() {
    setDragId(null)
  }

  function triggerPartition() {
    // Split nodes into two halves: force them apart visually for a moment
    setPartitionMode(true)
    setNodes(prev =>
      prev.map((n, i) => ({
        ...n,
        vx: (i < prev.length / 2 ? -1 : 1) * 6,
      })),
    )
    setTimeout(() => setPartitionMode(false), 2500)
  }

  function resetAll() {
    setNodes(randomNodes())
    setPackets([])
    setPartitionMode(false)
  }

  return (
    <div className={styles.container}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className={styles.network}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onClick={handleBackgroundClick}
      >
        <defs>
          <radialGradient id="nodeGlow">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.5" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <filter id="glow">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Edges */}
        {edges.map((ed, idx) => {
          const a = nodes[ed.a]
          const b = nodes[ed.b]
          if (!a.alive || !b.alive) return null
          const highlighted = hoverId === ed.a || hoverId === ed.b
          const broken =
            partitionMode &&
            ((ed.a < NUM_NODES / 2) !== (ed.b < NUM_NODES / 2))
          return (
            <line
              key={idx}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={broken ? 'var(--red)' : 'var(--accent)'}
              strokeWidth={highlighted ? 2 : 1}
              strokeDasharray={broken ? '4,4' : 'none'}
              opacity={broken ? 0.6 : highlighted ? 0.8 : 0.25}
            />
          )
        })}

        {/* Packets */}
        {packets.map(p => {
          const from = nodes[p.from]
          const to = nodes[p.to]
          if (!from.alive || !to.alive) return null
          const progress = Math.min(1, (Date.now() - p.born) / 1200)
          const x = from.x + (to.x - from.x) * progress
          const y = from.y + (to.y - from.y) * progress
          const color =
            p.kind === 'burst'
              ? 'var(--yellow)'
              : p.kind === 'user'
              ? 'var(--green)'
              : 'var(--accent)'
          return (
            <circle
              key={p.id}
              cx={x}
              cy={y}
              r={p.kind === 'burst' ? 5 : 3.5}
              fill={color}
              filter="url(#glow)"
              opacity={1 - progress}
            />
          )
        })}

        {/* Nodes */}
        {nodes.map((n, i) => (
          <g
            key={i}
            className="t-node"
            style={{ cursor: dragId === i ? 'grabbing' : 'grab' }}
            onPointerDown={e => onNodePointerDown(i, e)}
            onClick={e => handleNodeClick(i, e)}
            onDoubleClick={() => handleNodeDoubleClick(i)}
            onMouseEnter={() => setHoverId(i)}
            onMouseLeave={() => setHoverId(null)}
          >
            <circle cx={n.x} cy={n.y} r="22" fill="url(#nodeGlow)" />
            <circle
              cx={n.x}
              cy={n.y}
              r={hoverId === i ? 9 : 7}
              fill={n.alive ? 'var(--accent)' : 'var(--red)'}
              stroke={n.alive ? 'none' : 'var(--red)'}
              strokeWidth="2"
              opacity={n.alive ? 1 : 0.5}
              filter="url(#glow)"
            />
            {hoverId === i && (
              <text
                x={n.x}
                y={n.y - 18}
                textAnchor="middle"
                fill="var(--accent)"
                fontSize="13"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
                pointerEvents="none"
              >
                {n.label}
                {!n.alive && ' ✗'}
              </text>
            )}
          </g>
        ))}
      </svg>

      <div className={styles.text}>
        <h1 className={styles.title}>
          <span className={styles.titleLine1}>The Trouble with</span>
          <span className={styles.titleLine2}>Distributed Systems</span>
        </h1>
        <p className={styles.subtitle}>
          Designing Data-Intensive Applications — Capítulo 8
        </p>
        <p className={styles.author}>Martin Kleppmann</p>

        <div className={styles.controls}>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={e => {
              e.stopPropagation()
              triggerPartition()
            }}
          >
            ⚡ Network Partition
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={e => {
              e.stopPropagation()
              resetAll()
            }}
          >
            ♻ Reset
          </button>
        </div>

        <div className={styles.hint}>
          <span>Arrastra nodos · Click = burst · Doble-click = matar nodo</span>
          <br />
          <kbd>→</kbd> para navegar
        </div>
      </div>
    </div>
  )
}
