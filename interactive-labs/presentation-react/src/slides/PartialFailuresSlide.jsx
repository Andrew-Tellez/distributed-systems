import { useRef, useState } from 'react'
import anime from 'animejs'
import AnimationStage from '../components/AnimationStage'
import { BadBox, GoodBox, InfoBox } from '../components/InfoBox'
import Modal, { InfoButton } from '../components/Modal'
import modalStyles from '../components/Modal.module.css'
import styles from './PartialFailuresSlide.module.css'

const SAGA_SNIPPETS = [
  {
    id: 'types',
    label: 'saga.types.ts',
    desc: 'Paso + compensación (tipos)',
    code: `export interface SagaStep<TCtx> {
  name: string
  execute: (ctx: TCtx) => Promise<void>
  compensate: (ctx: TCtx) => Promise<void>
}

export interface TransferCtx {
  transferId: string  // idempotency key
  from: string
  to: string
  amount: number
  debited?: boolean
  credited?: boolean
}`,
  },
  {
    id: 'saga',
    label: 'transfer.saga.ts',
    desc: 'Orquestador con compensación',
    code: `import { Injectable, Logger } from '@nestjs/common'
import { SagaStep, TransferCtx } from './saga.types'
import { AccountsService } from './accounts.service'

@Injectable()
export class TransferSaga {
  private readonly logger = new Logger(TransferSaga.name)

  constructor(private accounts: AccountsService) {}

  private steps(): SagaStep<TransferCtx>[] {
    return [
      {
        name: 'debit',
        execute: async (c) => {
          await this.accounts.debit(
            c.from,
            c.amount,
            c.transferId,
          )
          c.debited = true
        },
        compensate: async (c) => {
          if (!c.debited) return
          await this.accounts.credit(
            c.from,
            c.amount,
            \`refund-\${c.transferId}\`,
          )
        },
      },
      {
        name: 'credit',
        execute: async (c) => {
          await this.accounts.credit(
            c.to,
            c.amount,
            c.transferId,
          )
          c.credited = true
        },
        compensate: async () => {
          // credit aún no aplicado
        },
      },
    ]
  }

  async run(ctx: TransferCtx): Promise<void> {
    const steps = this.steps()
    const done: SagaStep<TransferCtx>[] = []

    try {
      for (const step of steps) {
        this.logger.log(\`▶ \${step.name}\`)
        await step.execute(ctx)
        done.push(step)
      }
    } catch (err) {
      this.logger.warn(
        \`✖ Saga falló, compensando...\`,
      )
      // Revertir en orden inverso
      for (const step of done.reverse()) {
        try {
          await step.compensate(ctx)
          this.logger.log(\`↩ \${step.name} revertido\`)
        } catch (cErr) {
          this.logger.error(
            \`⚠ Compensación falló: \${step.name}\`,
            cErr,
          )
          // Encolar para retry manual / DLQ
        }
      }
      throw err
    }
  }
}`,
  },
  {
    id: 'module',
    label: 'transfers.module.ts',
    desc: 'Uso con idempotencia',
    code: `import { Module, Injectable } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { TransferSaga } from './transfer.saga'
import { AccountsService } from './accounts.service'

@Module({
  providers: [TransferSaga, AccountsService],
  exports: [TransferSaga],
})
export class TransfersModule {}

// transfers.controller.ts
@Injectable()
export class TransfersService {
  constructor(private saga: TransferSaga) {}

  async transfer(
    from: string,
    to: string,
    amount: number,
  ) {
    const transferId = randomUUID() // idempotency key
    await this.saga.run({
      transferId,
      from,
      to,
      amount,
    })
    return { transferId, status: 'COMPLETED' }
  }
}`,
  },
  {
    id: 'bullmq-module',
    label: 'bullmq.module.ts',
    desc: 'BullMQ con conexión resiliente a Redis',
    code: `import { Module } from '@nestjs/common'
import { BullModule } from '@nestjs/bullmq'
import type { JobsOptions } from 'bullmq'

// ⚠ UNA queue = UN módulo dueño. No registres
// la misma queue en varios módulos — termina
// con jobs encolados y NINGÚN worker tomándolos.

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { count: 1_000, age: 86_400 },
  removeOnFail: { count: 5_000, age: 604_800 },
}

export const LOCK_DURATION = 5 * 60 * 1_000 // 5 min
export const LOCK_RENEW_TIME = LOCK_DURATION / 2

@Module({
  imports: [
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST,
        port: +process.env.REDIS_PORT!,
        password: process.env.REDIS_PASSWORD,
        // OBLIGATORIOS para BullMQ:
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        // Resiliencia de red:
        keepAlive: 30_000,
        connectTimeout: 10_000,
        retryStrategy: (t) => Math.min(t * 200, 5_000),
        reconnectOnError: (err) =>
          err.message.includes('READONLY'),
      },
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }),
    BullModule.registerQueue(
      { name: 'transfers' },
      { name: 'transfers_dlq' },
    ),
  ],
  providers: [TransferWorker],
  exports: [BullModule],
})
export class QueuesModule {}`,
  },
  {
    id: 'bullmq-worker',
    label: 'transfer.worker.ts',
    desc: 'Worker resiliente (shutdown + DLQ)',
    code: `import {
  Processor,
  WorkerHost,
  OnWorkerEvent,
  InjectQueue,
} from '@nestjs/bullmq'
import { Logger, OnModuleDestroy } from '@nestjs/common'
import { Job, Queue } from 'bullmq'

@Processor('transfers', {
  concurrency: +(process.env.WORKER_CONCURRENCY ?? 10),
  lockDuration: 5 * 60 * 1_000,
  lockRenewTime: 2.5 * 60 * 1_000,
})
export class TransferWorker
  extends WorkerHost
  implements OnModuleDestroy
{
  private readonly logger = new Logger(TransferWorker.name)

  constructor(
    private saga: TransferSaga,
    @InjectQueue('transfers_dlq') private dlq: Queue,
  ) { super() }

  async process(job: Job) {
    this.logger.log({
      msg: 'job.start',
      jobId: job.id,
      attempt: job.attemptsMade + 1,
    })
    return this.saga.run(job.data)
  }

  // Eventos para observabilidad
  @OnWorkerEvent('ready')
  onReady() {
    this.logger.log({ msg: 'worker.ready' })
  }

  @OnWorkerEvent('stalled')
  onStalled(jobId: string) {
    this.logger.warn({ msg: 'worker.stalled', jobId })
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, err: Error) {
    if (!job) return
    const final =
      job.attemptsMade >= (job.opts.attempts ?? 1)
    this.logger.error({
      msg: 'worker.failed',
      jobId: job.id,
      finalAttempt: final,
      error: err.message,
    })
    if (!final) return
    // Agotó retries → a la DLQ
    await this.dlq.add(job.name, {
      originalData: job.data,
      failedReason: err.message,
      failedAt: new Date().toISOString(),
    })
  }

  // GRACEFUL SHUTDOWN — libera locks
  async onModuleDestroy() {
    this.logger.log({ msg: 'worker.shutdown.start' })
    await this.worker.close()
    this.logger.log({ msg: 'worker.shutdown.done' })
  }
}

// main.ts: app.enableShutdownHooks()
// ¡NO uses process.on('SIGTERM', () => exit(0))!`,
  },
  {
    id: 'bullmq-registry',
    label: 'queue.registry.ts',
    desc: 'Capa 1: Registry único + test de cobertura',
    code: `// shared/queues/registry.ts
import { Type } from '@nestjs/common'
import { WorkerHost } from '@nestjs/bullmq'

// SOURCE OF TRUTH: una queue = un worker
export const QUEUE_REGISTRY = {
  transfers: {
    processor: TransferWorker,
    ownerModule: 'TransfersModule',
  },
  notifications: {
    processor: NotificationWorker,
    ownerModule: 'NotificationsModule',
  },
  payments: {
    processor: PaymentWorker,
    ownerModule: 'PaymentsModule',
  },
} as const satisfies Record<
  string,
  {
    processor: Type<WorkerHost>
    ownerModule: string
  }
>

// ───────────────────────────────────────
// queue-coverage.spec.ts — CI fail-safe
// ───────────────────────────────────────
describe('Queue coverage', () => {
  it('cada queue tiene @Processor instanciado', async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    for (const [name, { processor }] of
      Object.entries(QUEUE_REGISTRY)) {
      const instance = mod.get(processor, {
        strict: false,
      })
      expect(
        instance,
        \`Worker para "\${name}" no existe\`,
      ).toBeDefined()
      expect(instance.worker).toBeDefined()
    }
  })
})`,
  },
  {
    id: 'bullmq-bootstrap',
    label: 'main.ts',
    desc: 'Capa 2: Bootstrap aborta si falta worker',
    code: `// main.ts
import { NestFactory } from '@nestjs/core'
import { Logger } from '@nestjs/common'
import { AppModule } from './app.module'
import { QUEUE_REGISTRY } from './shared/queues/registry'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  const logger = new Logger('Bootstrap')

  // OBLIGATORIO: activa OnModuleDestroy en SIGTERM
  app.enableShutdownHooks()

  // ⚠ Assert: cada queue tiene su worker en RUNNING
  for (const [name, { processor }] of
    Object.entries(QUEUE_REGISTRY)) {
    const instance = app.get(processor)

    if (!instance?.worker?.isRunning()) {
      logger.error({
        msg: 'FATAL: worker no está corriendo',
        queue: name,
        processor: processor.name,
      })
      // Deja que el supervisor reinicie el pod
      process.exit(1)
    }

    logger.log({
      msg: 'worker.verified',
      queue: name,
    })
  }

  await app.listen(+(process.env.PORT ?? 3000))
  logger.log('App listo — todos los workers vivos')
}

bootstrap().catch((err) => {
  console.error('Bootstrap failed', err)
  process.exit(1)
})

// ⚠ JAMÁS:
// process.on('SIGTERM', () => process.exit(0))
// → rompe el graceful shutdown de Nest`,
  },
  {
    id: 'bullmq-k8s',
    label: 'worker-deployment.yaml',
    desc: 'Capa 3-4: K8s + KEDA + PDB',
    code: `# Deployment dedicado SOLO para workers
apiVersion: apps/v1
kind: Deployment
metadata:
  name: transfers-worker
spec:
  replicas: 2                           # siempre >= 1
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0                 # nunca bajar de N
  selector:
    matchLabels: { app: transfers-worker }
  template:
    metadata:
      labels: { app: transfers-worker }
    spec:
      terminationGracePeriodSeconds: 300  # >= lockDuration
      containers:
        - name: worker
          image: myservice:latest
          args: ["node", "dist/main.js", "--worker-only"]
          env:
            - { name: WORKER_CONCURRENCY, value: "10" }
          livenessProbe:                  # mata pod si muere
            httpGet: { path: /healthz, port: 3000 }
            initialDelaySeconds: 30
            periodSeconds: 15
            failureThreshold: 3
          readinessProbe:
            httpGet: { path: /healthz, port: 3000 }
            periodSeconds: 10
---
# PodDisruptionBudget: no bajar de 1 en drenos/updates
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: transfers-worker-pdb
spec:
  minAvailable: 1
  selector:
    matchLabels: { app: transfers-worker }
---
# KEDA: auto-escala según profundidad de la queue
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: transfers-worker-scaler
spec:
  scaleTargetRef: { name: transfers-worker }
  minReplicaCount: 1                    # NUNCA cero
  maxReplicaCount: 10
  pollingInterval: 15
  cooldownPeriod: 120
  triggers:
    - type: redis
      metadata:
        address: redis-master:6379
        # BullMQ hash tag: {queue}
        listName: "bull:{transfers}:wait"
        listLength: "50"`,
  },
  {
    id: 'bullmq-metrics',
    label: 'queue.metrics.ts',
    desc: 'Capa 5: Métricas Prometheus + alertas',
    code: `import { Injectable, Logger } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Cron } from '@nestjs/schedule'
import { getQueueToken } from '@nestjs/bullmq'
import { Gauge } from 'prom-client'
import { QUEUE_REGISTRY } from './registry'

@Injectable()
export class QueueMetricsService {
  private readonly logger = new Logger(QueueMetricsService.name)

  private readonly waiting = new Gauge({
    name: 'queue_waiting',
    help: 'Jobs en waiting',
    labelNames: ['queue'],
  })
  private readonly active = new Gauge({
    name: 'queue_active',
    help: 'Jobs en active',
    labelNames: ['queue'],
  })
  private readonly running = new Gauge({
    name: 'worker_running',
    help: '1 si worker isRunning(), 0 si no',
    labelNames: ['queue'],
  })

  constructor(private moduleRef: ModuleRef) {}

  @Cron('*/30 * * * * *') // cada 30s
  async collect() {
    for (const [name, { processor }] of
      Object.entries(QUEUE_REGISTRY)) {
      try {
        const worker = this.moduleRef.get(processor, {
          strict: false,
        })
        const queue = this.moduleRef.get(
          getQueueToken(name),
          { strict: false },
        )

        this.waiting.set(
          { queue: name },
          await queue.getWaitingCount(),
        )
        this.active.set(
          { queue: name },
          await queue.getActiveCount(),
        )
        this.running.set(
          { queue: name },
          worker.worker.isRunning() ? 1 : 0,
        )
      } catch (err) {
        this.logger.error({
          msg: 'metrics.collect.failed',
          queue: name,
          error: (err as Error).message,
        })
      }
    }
  }
}

/* ─── prometheus-rules.yaml ───
groups:
- name: bullmq
  rules:
  - alert: WorkerDown
    expr: worker_running == 0
    for: 1m
    annotations:
      summary: "Worker caído: {{ $labels.queue }}"
      severity: critical

  - alert: QueueBacklog
    expr: queue_waiting > 1000
    for: 5m
    annotations:
      summary: "{{ $labels.queue }} acumula jobs"

  - alert: WorkerStuck
    expr: queue_waiting > 0 and queue_active == 0
    for: 2m
    annotations:
      summary: "Jobs sin procesarse (nadie suscrito)"
*/`,
  },
  {
    id: 'bullmq-boot',
    label: 'main.ts (boot assertion)',
    desc: 'Aborta si alguna queue no está ready',
    code: `import { NestFactory } from '@nestjs/core'
import { CustomLogger } from '@zazpay/common'
import { AppModule } from './app.module'
import {
  QueueHealthService,
} from './shared/queues/queue-health.service'

async function bootstrap() {
  const logger = new CustomLogger()

  const app = await NestFactory.create(AppModule)

  // OBLIGATORIO: sin esto OnModuleDestroy no corre
  // en SIGTERM y los locks quedan colgados.
  app.enableShutdownHooks()

  // ── Bootstrap assertion ──────────────────────
  // Asegura que TODAS las queues estén registradas
  // y con su cliente de Redis en 'ready' antes de
  // aceptar tráfico. Si tras el timeout algo falla,
  // abortamos — el supervisor (Docker/PM2) reinicia.
  //
  // Previene el caso más peligroso: un @Processor
  // olvidado en providers → queue sin worker → jobs
  // acumulándose en un agujero negro sin avisar.
  if (process.env.SKIP_BOOT_QUEUE_ASSERT !== 'true') {
    const queueHealth = app.get(QueueHealthService)
    const timeoutMs = Number(
      process.env.BOOT_QUEUE_TIMEOUT_MS ?? 30_000,
    )
    const pollMs = 1_000
    const deadline = Date.now() + timeoutMs

    // Poll hasta que todas reporten ok o timeout
    let report = await queueHealth.check()
    while (!report.ok && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollMs))
      report = await queueHealth.check()
    }

    if (!report.ok) {
      const broken = report.queues.filter((q) => !q.ok)
      logger.error(
        \`Boot assertion failed — queues not ready: \` +
        JSON.stringify(broken),
      )
      await app.close()
      process.exit(1)  // supervisor reinicia
    }

    logger.log(
      \`Boot assertion passed — \` +
      \`\${report.queues.length} queues ready\`,
    )
  }

  await app.listen(process.env.PORT ?? 3000)
  logger.log('App running — all workers alive')
}

bootstrap()

// ⚠ JAMÁS:
// process.on('SIGTERM', () => process.exit(0))
// → corta el shutdown de Nest y deja locks colgados`,
  },
  {
    id: 'bullmq-autoheal',
    label: 'queue-auto-heal.service.ts',
    desc: 'Auto-heal de casos transitorios (cron)',
    code: `import { getQueueToken } from '@nestjs/bull'
import {
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Cron, CronExpression } from '@nestjs/schedule'
import { Queue } from 'bull'

/**
 * Auto-heal SOLO para casos transitorios:
 *  - Queue pausada accidentalmente → resume
 *  - Cambios en clientStatus de ioredis → log
 *
 * NO intenta re-instanciar módulos ni crear
 * processors. Eso es un bug de código y debe
 * reventar el bootstrap (ver main.ts).
 */

const WARMUP_MS = 60_000

@Injectable()
export class QueueAutoHealService
  implements OnModuleInit
{
  private readonly logger = new Logger(
    QueueAutoHealService.name,
  )
  private bootedAt = Date.now()
  private lastStatus = new Map<string, string>()

  constructor(private moduleRef: ModuleRef) {}

  onModuleInit() {
    this.bootedAt = Date.now()
  }

  @Cron(CronExpression.EVERY_30_SECONDS)
  async heal() {
    // Respeta warmup: durante los primeros 60s
    // los workers aún pueden estar inicializando
    if (Date.now() - this.bootedAt < WARMUP_MS) return

    for (const name of WATCHED_QUEUES) {
      const queue = this.getQueue(name)
      if (!queue) continue

      await this.healPaused(name, queue)
      this.trackClientStatus(name, queue)
    }
  }

  private async healPaused(name: string, queue: Queue) {
    const paused = await queue.isPaused()
    if (!paused) return

    this.logger.warn({
      msg: 'auto_heal.queue_paused_detected',
      queue: name,
    })

    try {
      await queue.resume()
      this.logger.log({
        msg: 'auto_heal.queue_resumed',
        queue: name,
      })
    } catch (err) {
      this.logger.error({
        msg: 'auto_heal.queue_resume_failed',
        queue: name,
        error: (err as Error).message,
      })
    }
  }

  private trackClientStatus(name: string, queue: Queue) {
    const current = queue.client.status
    const prev = this.lastStatus.get(name)
    if (prev === current) return
    this.lastStatus.set(name, current)
    if (current !== 'ready') {
      this.logger.warn({
        msg: 'auto_heal.client_degraded',
        queue: name,
        status: current,
      })
    } else if (prev && prev !== 'ready') {
      this.logger.log({
        msg: 'auto_heal.client_recovered',
        queue: name,
      })
    }
  }

  private getQueue(name: string): Queue | undefined {
    try {
      return this.moduleRef.get<Queue>(
        getQueueToken(name),
        { strict: false },
      )
    } catch {
      return undefined
    }
  }
}`,
  },
  {
    id: 'bullmq-ops',
    label: 'queue-ops.controller.ts',
    desc: 'Endpoint operativo (separado del /healthz)',
    code: `import { getQueueToken } from '@nestjs/bull'
import {
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Queue } from 'bull'
import { OpsAuthGuard } from './ops-auth.guard'

/**
 * ¿Por qué NO en /healthz?
 *  - /healthz debe ser idempotente, barato y sin
 *    efectos. Un GET con side effects es footgun.
 *  - Load balancers golpean /healthz cada 15s.
 *  - Queremos que OPS decida explícitamente
 *    cuándo reparar.
 */
@Controller('ops/queues')
@UseGuards(OpsAuthGuard)
export class QueueOpsController {
  constructor(private moduleRef: ModuleRef) {}

  @Post(':name/resume')
  @HttpCode(200)
  async resume(@Param('name') name: string) {
    const queue = this.getQueue(name)
    if (!(await queue.isPaused())) {
      return {
        ok: true,
        queue: name,
        action: 'noop',
        note: 'was not paused',
      }
    }
    await queue.resume()
    return { ok: true, queue: name, action: 'resumed' }
  }

  @Post(':name/pause')
  @HttpCode(200)
  async pause(@Param('name') name: string) {
    const queue = this.getQueue(name)
    await queue.pause()
    return { ok: true, queue: name, action: 'paused' }
  }

  @Post(':name/retry-failed')
  @HttpCode(200)
  async retryFailed(@Param('name') name: string) {
    const queue = this.getQueue(name)
    const failed = await queue.getFailed()
    if (failed.length === 0) {
      return { ok: true, queue: name, retried: 0 }
    }
    const results = await Promise.allSettled(
      failed.map((job) => job.retry()),
    )
    const retried = results.filter(
      (r) => r.status === 'fulfilled',
    ).length
    return {
      ok: retried === results.length,
      queue: name,
      retried,
      errored: results.length - retried,
      total: results.length,
    }
  }

  private getQueue(name: string): Queue {
    const q = this.moduleRef.get<Queue>(
      getQueueToken(name),
      { strict: false },
    )
    if (!q) {
      throw new NotFoundException(
        \`Queue "\${name}" not found\`,
      )
    }
    return q
  }
}

// ops-auth.guard.ts — header-based, fail-closed
@Injectable()
export class OpsAuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const expected = process.env.OPS_QUEUE_TOKEN
    if (!expected) {
      throw new UnauthorizedException(
        'Missing OPS_QUEUE_TOKEN',
      )
    }
    const got = ctx.switchToHttp()
      .getRequest()
      .headers['x-ops-token']
    if (got !== expected) {
      throw new UnauthorizedException('Invalid token')
    }
    return true
  }
}

// Uso:
// curl -X POST -H 'X-Ops-Token: $TOKEN' \\
//   http://gateway/ops/queues/payment-automatic/resume`,
  },
  {
    id: 'bullmq-health',
    label: 'queue.health.ts',
    desc: 'Health check profundo del worker',
    code: `import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
} from '@nestjs/terminus'
import { InjectQueue } from '@nestjs/bullmq'
import { Injectable } from '@nestjs/common'
import { Queue } from 'bullmq'

/**
 * ⚠ redis.ping() NO basta.
 * Valida: worker vivo + queue no pausada +
 * backlog razonable.
 */
@Injectable()
export class QueueHealthIndicator extends HealthIndicator {
  constructor(
    @InjectQueue('transfers') private queue: Queue,
    private worker: TransferWorker,
  ) { super() }

  async check(
    key: string,
    maxWaiting = 5_000,
  ): Promise<HealthIndicatorResult> {
    const [waiting, active, paused] = await Promise.all([
      this.queue.getWaitingCount(),
      this.queue.getActiveCount(),
      this.queue.isPaused(),
    ])

    // Detecta el caso crítico: worker no
    // instanciado o muerto silenciosamente
    const running = this.worker.worker.isRunning()
    const healthy = running && !paused && waiting < maxWaiting

    const result = this.getStatus(key, healthy, {
      workerRunning: running,
      waiting,
      active,
      paused,
    })
    if (healthy) return result
    throw new HealthCheckError('Queue unhealthy', result)
  }
}

// Debug rápido si "los jobs no se procesan":
// redis-cli LLEN "bull:{transfers}:wait"
// redis-cli LLEN "bull:{transfers}:active"
// redis-cli SMEMBERS "bull:{transfers}:stalled"
//
// waiting>0 + active=0 + stalled=0
//   → NO HAY WORKER SUSCRITO`,
  },
]

export default function PartialFailuresSlide({ isActive }) {
  const svgRef = useRef(null)
  const [activeTab, setActiveTab] = useState('types')
  const [collapsed, setCollapsed] = useState(false)
  const [openModal, setOpenModal] = useState(null) // 'bullmq' | 'pyramid' | null
  const active = SAGA_SNIPPETS.find(s => s.id === activeTab)

  function handlePlay(done) {
    const svg = svgRef.current
    if (!svg) return

    // Reset
    svg.querySelectorAll('.pf-anim').forEach(el => { el.style.opacity = '0' })

    const tl = anime.timeline({ easing: 'easeOutQuad', complete: done })

    // ── Phase 1: Debit request A → B ──
    tl.add({
      targets: '#pf-pkt1',
      opacity: [0, 1],
      cx: [170, 370],
      duration: 700,
      easing: 'easeInOutQuad',
    })
    // Trail glow
    .add({
      targets: '#pf-trail1',
      opacity: [0.6, 0],
      x1: [170, 300],
      x2: [170, 370],
      duration: 400,
    }, '-=500')
    // Node A success flash
    .add({
      targets: '#pf-nodeA-ring',
      opacity: [0, 0.8, 0],
      r: [42, 55],
      duration: 600,
      easing: 'easeOutExpo',
    })
    .add({
      targets: '#pf-statusA',
      opacity: [0, 1],
      translateY: [-8, 0],
      duration: 400,
    }, '-=400')
    .add({
      targets: '#pf-pkt1',
      opacity: 0,
      duration: 100,
    })

    // ── Phase 2: Credit request B → DB (FAILS) ──
    .add({
      targets: '#pf-pkt2',
      opacity: [0, 1],
      cx: [430, 560],
      duration: 500,
      easing: 'easeInQuad',
    })
    // Explosion
    .add({
      targets: '.pf-spark',
      opacity: [0, 1],
      strokeDashoffset: [15, 0],
      duration: 250,
      easing: 'easeOutExpo',
    })
    .add({
      targets: '#pf-pkt2',
      opacity: 0,
      r: [8, 0],
      duration: 200,
    }, '-=200')
    // Scatter particles
    .add({
      targets: '.pf-particle',
      opacity: [1, 0],
      translateX: () => anime.random(-50, 50),
      translateY: () => anime.random(-50, 50),
      scale: [1, 0],
      duration: 600,
      easing: 'easeOutExpo',
    }, '-=200')
    // Node B error flash
    .add({
      targets: '#pf-nodeB-ring',
      opacity: [0, 0.8, 0],
      r: [42, 55],
      stroke: 'var(--red)',
      duration: 600,
    })
    .add({
      targets: '#pf-statusB',
      opacity: [0, 1],
      translateY: [-8, 0],
      duration: 400,
    }, '-=400')

    // ── Phase 3: Money lost ──
    .add({
      targets: '#pf-dollar',
      opacity: [0, 1],
      translateY: [-20, 60],
      duration: 800,
      easing: 'easeInQuad',
    })
    .add({
      targets: '#pf-dollar',
      opacity: [1, 0.3],
      duration: 400,
    })
    .add({
      targets: '#pf-lost',
      opacity: [0, 1],
      scale: [0.7, 1],
      duration: 500,
      easing: 'easeOutElastic(1, .5)',
    })
    // Shake
    .add({
      targets: '#pf-lost',
      translateX: [-6, 6, -4, 4, -2, 2, 0],
      duration: 500,
      easing: 'easeInOutSine',
    })
    .add({ duration: 800 })

    // ── Phase 4: Solution ──
    .add({
      targets: '.pf-problem',
      opacity: [1, 0.15],
      duration: 500,
    })
    .add({
      targets: '#pf-solution-box',
      opacity: [0, 1],
      scale: [0.9, 1],
      duration: 500,
    })
    // Atomic transaction line
    .add({
      targets: '#pf-atomic-line',
      strokeDashoffset: [anime.setDashoffset, 0],
      opacity: [0, 1],
      duration: 800,
    })
    // Success checkmark
    .add({
      targets: '#pf-check',
      opacity: [0, 1],
      scale: [0, 1],
      duration: 500,
      easing: 'easeOutElastic(1, .5)',
    })
    .add({
      targets: '#pf-solution-text',
      opacity: [0, 1],
      duration: 400,
    })
  }

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
      <h2 className={styles.slideTitle}>Fallas Parciales</h2>
      <p className={styles.concept}>
        En un sistema distribuido, parte del sistema puede fallar mientras otra parte funciona.
        Una operación de dos pasos puede tener éxito en el primero y fallar en el segundo,
        dejando el sistema en un estado inconsistente.
      </p>

      <AnimationStage onPlay={handlePlay} height={380}>
        <svg ref={svgRef} viewBox="0 0 800 380">
          <defs>
            <filter id="pfGlow">
              <feGaussianBlur stdDeviation="5" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
            <linearGradient id="netLine" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.3"/>
              <stop offset="50%" stopColor="var(--accent)" stopOpacity="0.1"/>
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.3"/>
            </linearGradient>
          </defs>

          {/* Network lines */}
          <line x1="170" y1="100" x2="370" y2="100" stroke="url(#netLine)" strokeWidth="2" strokeDasharray="6,4"/>
          <line x1="430" y1="100" x2="630" y2="100" stroke="url(#netLine)" strokeWidth="2" strokeDasharray="6,4"/>

          {/* Node A: Service A */}
          <g className="pf-problem">
            <circle cx="120" cy="100" r="42" fill="var(--bg-card)" stroke="var(--accent)" strokeWidth="1.5"/>
            <circle id="pf-nodeA-ring" cx="120" cy="100" r="42" fill="none" stroke="var(--green)" strokeWidth="3" opacity="0" className="pf-anim"/>
            <text x="120" y="96" textAnchor="middle" fill="var(--accent)" fontSize="11" fontWeight="600">Service</text>
            <text x="120" y="110" textAnchor="middle" fill="var(--accent)" fontSize="11" fontWeight="600">A</text>
          </g>

          {/* Node B: Service B */}
          <g className="pf-problem">
            <circle cx="400" cy="100" r="42" fill="var(--bg-card)" stroke="var(--accent)" strokeWidth="1.5"/>
            <circle id="pf-nodeB-ring" cx="400" cy="100" r="42" fill="none" stroke="var(--red)" strokeWidth="3" opacity="0" className="pf-anim"/>
            <text x="400" y="96" textAnchor="middle" fill="var(--accent)" fontSize="11" fontWeight="600">Service</text>
            <text x="400" y="110" textAnchor="middle" fill="var(--accent)" fontSize="11" fontWeight="600">B</text>
          </g>

          {/* Node C: Database */}
          <g className="pf-problem">
            <circle cx="680" cy="100" r="42" fill="var(--bg-card)" stroke="var(--accent)" strokeWidth="1.5"/>
            <text x="680" y="104" textAnchor="middle" fill="var(--accent)" fontSize="11" fontWeight="600">Database</text>
          </g>

          {/* Packets */}
          <line id="pf-trail1" className="pf-anim" x1="170" y1="100" x2="170" y2="100" stroke="var(--green)" strokeWidth="4" opacity="0" strokeLinecap="round"/>
          <circle id="pf-pkt1" className="pf-anim" cx="170" cy="100" r="8" fill="var(--green)" filter="url(#pfGlow)" style={{ opacity: 0 }}/>
          <circle id="pf-pkt2" className="pf-anim" cx="430" cy="100" r="8" fill="var(--green)" filter="url(#pfGlow)" style={{ opacity: 0 }}/>

          {/* Explosion sparks */}
          {[0, 40, 80, 120, 160, 200, 240, 280, 320].map(angle => (
            <line key={angle} className="pf-spark pf-anim"
              x1="560" y1="100"
              x2={560 + Math.cos(angle * Math.PI / 180) * 25}
              y2={100 + Math.sin(angle * Math.PI / 180) * 25}
              stroke="var(--red)" strokeWidth="2" strokeLinecap="round" style={{ opacity: 0 }}/>
          ))}
          {/* Scatter particles */}
          {[0,1,2,3,4,5,6,7].map(i => (
            <circle key={i} className="pf-particle pf-anim" cx="560" cy="100" r="3"
              fill={['var(--red)', 'var(--yellow)', 'var(--orange)'][i % 3]} style={{ opacity: 0 }}/>
          ))}

          {/* Status labels */}
          <g id="pf-statusA" className="pf-anim pf-problem" style={{ opacity: 0 }}>
            <text x="120" y="165" textAnchor="middle" fill="var(--green)" fontSize="13" fontWeight="700">✓ Debit OK</text>
          </g>
          <g id="pf-statusB" className="pf-anim pf-problem" style={{ opacity: 0 }}>
            <text x="400" y="165" textAnchor="middle" fill="var(--red)" fontSize="13" fontWeight="700">✗ Credit FAILED</text>
          </g>

          {/* Dollar falling */}
          <text id="pf-dollar" className="pf-anim pf-problem" x="400" y="220" textAnchor="middle" fontSize="32" style={{ opacity: 0 }}>💸</text>

          {/* Money lost */}
          <g id="pf-lost" className="pf-anim pf-problem" style={{ opacity: 0 }}>
            <rect x="300" y="310" width="200" height="40" rx="10" fill="rgba(255,68,102,0.12)" stroke="var(--red)" strokeWidth="1.5"/>
            <text x="400" y="335" textAnchor="middle" fill="var(--red)" fontSize="16" fontWeight="700" fontFamily="JetBrains Mono, monospace">$200 PERDIDOS</text>
          </g>

          {/* ── SOLUTION overlay ── */}
          <g id="pf-solution-box" className="pf-anim" style={{ opacity: 0, transformOrigin: '400px 200px' }}>
            <rect x="180" y="60" width="440" height="80" rx="14" fill="var(--bg-card)" stroke="var(--green)" strokeWidth="2"/>
            <text x="400" y="95" textAnchor="middle" fill="var(--green)" fontSize="13" fontWeight="600">Saga: consistencia eventual con compensación</text>
            <text x="400" y="120" textAnchor="middle" fill="var(--text-dim)" fontSize="11">Si Credit falla → ejecuta compensación que revierte Debit</text>
          </g>
          <path id="pf-atomic-line" className="pf-anim" d="M 200 140 C 300 180 500 180 600 140" fill="none" stroke="var(--green)" strokeWidth="2.5" strokeDasharray="500" style={{ opacity: 0 }}/>
          <g id="pf-check" className="pf-anim" style={{ opacity: 0, transformOrigin: '400px 200px' }}>
            <circle cx="400" cy="200" r="24" fill="rgba(0,255,148,0.1)" stroke="var(--green)" strokeWidth="2"/>
            <path d="M388 200 L396 208 L414 190" fill="none" stroke="var(--green)" strokeWidth="3" strokeLinecap="round"/>
          </g>
          <text id="pf-solution-text" className="pf-anim" x="400" y="250" textAnchor="middle" fill="var(--green)" fontSize="14" fontWeight="600" style={{ opacity: 0 }}>
            Idempotency Key + Saga Pattern
          </text>
        </svg>
      </AnimationStage>

      <div className={styles.explanations}>
        <BadBox>El débito tuvo éxito pero el crédito falló — $200 desaparecen del sistema sin notificación.</BadBox>
        <GoodBox>
          <strong>Saga Pattern</strong> — no es atómico (2PC lo sería, pero no escala entre servicios).
          Cada paso tiene una <em>compensación</em> que revierte su efecto: si Credit falla, se ejecuta
          un refund del Debit. El sistema llega a un <strong>estado consistente</strong> vía
          consistencia eventual, no "todo o nada". Idempotency keys hacen seguros los reintentos.
        </GoodBox>
        <InfoBox>
          ⚠️ <strong>Aclaración:</strong> Saga garantiza consistencia, <u>no atomicidad</u>.
          Durante la ejecución existen estados intermedios visibles; el objetivo es poder
          <em> recuperarse</em> a un estado estable, no evitar que el fallo parcial ocurra.
        </InfoBox>

        <InfoButton
          icon="🛠"
          label="Caso real — 'jobs encolados pero sin worker' (BullMQ) · anti-patrones y fixes"
          onClick={() => setOpenModal('bullmq')}
        />

        <InfoButton
          icon="🗼"
          label="Pirámide de garantías — ¿cómo aseguro que SIEMPRE haya un worker vivo?"
          onClick={() => setOpenModal('pyramid')}
        />

        <InfoBox>
          📚 <strong>Referencias consultadas:</strong>
          <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
            <li>
              <a
                href="https://temporal.io/blog/saga-pattern-made-easy"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#a9d0ff', textDecoration: 'underline' }}
              >
                Saga Pattern Made Easy — Temporal.io
              </a>
            </li>
            <li>
              <a
                href="https://learn.microsoft.com/es-es/azure/architecture/patterns/saga"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#a9d0ff', textDecoration: 'underline' }}
              >
                Patrón Saga — Microsoft Azure Architecture Center
              </a>
            </li>
          </ul>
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
            <p className={styles.sidebarSubtitle}>Saga con compensación + idempotencia</p>

            <div className={styles.tabs}>
              {SAGA_SNIPPETS.map(snip => (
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
                🧩 <strong>Para producción:</strong> orquesta sagas con{' '}
                <code>Temporal</code>, <code>@nestjs/bullmq</code> o un outbox
                pattern para no perder compensaciones ante crashes.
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

      <Modal
        open={openModal === 'bullmq'}
        onClose={() => setOpenModal(null)}
        title="🛠 Caso real: jobs encolados pero nadie los procesa"
        subtitle="BullMQ · Anti-patrones y fixes (basado en gateway/pull/4)"
      >
        <p>
          Una Saga puede encolar pasos como jobs asíncronos — si el worker no está vivo,
          el sistema queda a medio camino y el usuario no se entera. Estos son los siete
          anti-patrones que hemos visto en producción:
        </p>

        <h3>Anti-patrones que nos han mordido</h3>
        <div className={modalStyles.row}>
          <strong>registerQueue duplicado</strong>
          <span><code>BullModule.registerQueue()</code> en varios módulos → jobs encolados a una instancia, worker suscrito a otra. <strong>Regla: una queue = un módulo dueño.</strong></span>
        </div>
        <div className={modalStyles.row}>
          <strong>@Processor fuera de providers</strong>
          <span>Nest no lo instancia. Cero errores, solo silencio — los jobs se acumulan y nadie se entera.</span>
        </div>
        <div className={modalStyles.row}>
          <strong>Sin graceful shutdown</strong>
          <span>Falta <code>app.enableShutdownHooks()</code> o se usa <code>process.exit(0)</code> en SIGTERM → el pod muere con el lock activo; el job queda stalled.</span>
        </div>
        <div className={modalStyles.row}>
          <strong>removeOnFail: true</strong>
          <span>Sin <code>attempts</code>, el primer error transitorio = job perdido sin rastro. Debe ser <code>{'{ count: 5000, age: 7d }'}</code>.</span>
        </div>
        <div className={modalStyles.row}>
          <strong>lockDuration default (30s)</strong>
          <span>Con jobs de 2 min BullMQ los marca stalled y los reintenta aunque estén vivos. Duplica trabajo.</span>
        </div>
        <div className={modalStyles.row}>
          <strong>maxRetriesPerRequest: 3</strong>
          <span>Default de ioredis — rompe <code>BRPOP</code> (comando bloqueante) y el worker deja de consumir en silencio. Debe ser <code>null</code>.</span>
        </div>
        <div className={modalStyles.row}>
          <strong>Health check superficial</strong>
          <span>Si sólo hace <code>redis.ping()</code>, K8s cree que todo está bien mientras el worker está muerto.</span>
        </div>

        <h3>Reglas de oro</h3>
        <ol>
          <li><code>attempts ≥ 3</code> + backoff exponencial + DLQ para jobs agotados.</li>
          <li><code>OnModuleDestroy</code> con <code>worker.close()</code> para liberar locks.</li>
          <li><code>lockDuration</code> ≥ p99 del job, <code>lockRenewTime</code> = 50%.</li>
          <li>Health check valida <code>worker.isRunning()</code>, <strong>no</strong> solo el ping.</li>
          <li>En K8s: <code>terminationGracePeriodSeconds ≥ lockDuration</code>.</li>
        </ol>

        <h3>Debug rápido</h3>
        <p>
          Si sospechas que los jobs no se procesan:
        </p>
        <pre style={{
          background: '#0a0a1f',
          padding: '12px',
          borderRadius: '6px',
          fontSize: '0.8rem',
          color: '#a9d0ff',
          overflowX: 'auto',
        }}>
{`redis-cli LLEN "bull:{queue}:wait"
redis-cli LLEN "bull:{queue}:active"
redis-cli SMEMBERS "bull:{queue}:stalled"`}
        </pre>
        <p>
          Si <code>waiting &gt; 0</code> con <code>active = 0</code> y <code>stalled = 0</code> →{' '}
          <strong>no hay worker suscrito</strong>.
        </p>

        <h3>Referencia interna</h3>
        <p>
          <a href="https://github.com/ZAZPAY/gateway/pull/4" target="_blank" rel="noopener noreferrer">
            ZAZPAY/gateway#4 — feat(queues): resilient Bull Redis connection, bounded retries, deep healthz
          </a>
          {' '}— remediación real donde cableamos <code>buildBullQueueOptions()</code> en 21 registraciones,
          aplicamos <code>DEFAULT_BULL_JOB_OPTIONS</code> y el <code>/healthz</code> profundo de 17 queues.
        </p>
      </Modal>

      <Modal
        open={openModal === 'pyramid'}
        onClose={() => setOpenModal(null)}
        title="🗼 Cómo garantizamos que SIEMPRE haya un worker en cada queue"
        subtitle="Implementación real en ZAZPAY/gateway"
      >
        <p>
          Cada microservicio es un proceso Node con <code>@nestjs/bull</code> embebido — la
          misma librería abre la conexión a Redis, registra las queues y levanta los workers
          dentro del mismo proceso. Las garantías se apilan en <strong>4 capas</strong>, cada
          una atrapa lo que la anterior dejó pasar.
        </p>

        <div className={modalStyles.pyramid}>
{`         ┌─────────────────────────────────────────────┐
      4  │ 🔧 /ops/queues/:name/{resume|retry}          │ ← reparación manual
         ├─────────────────────────────────────────────┤
      3  │ 🔄 Auto-heal cron + supervisor del proceso  │ ← recuperación automática
         ├─────────────────────────────────────────────┤
      2  │ 🚫 Boot assertion: abort si alguna no OK    │ ← no arranca en mal estado
         ├─────────────────────────────────────────────┤
      1  │ 📡 /healthz profundo + registry de queues   │ ← detecta el problema
         └─────────────────────────────────────────────┘`}
        </div>

        <h3>Capa 1 — Detección: <code>/healthz</code> profundo</h3>
        <p>
          <code>QueueHealthService</code> recorre el registry de queues esperadas y por cada una
          obtiene la instancia desde <code>ModuleRef</code>:
        </p>
        <ul>
          <li><code>clientStatus</code> del socket de ioredis (debe ser <code>'ready'</code>).</li>
          <li><code>queue.isPaused()</code>.</li>
          <li>Counters: <code>waiting</code>, <code>active</code>, <code>delayed</code>, <code>failed</code>.</li>
          <li>Si <code>ModuleRef.get()</code> tira → <code>queue_not_registered</code> — detecta el caso "processor olvidado en providers".</li>
        </ul>
        <p>
          <code>/healthz</code> devuelve <strong>503</strong> si alguna queue no está
          <code>ready</code> o está pausada. Docker healthcheck lo consume y marca el contenedor
          unhealthy.
        </p>

        <h3>Capa 2 — Prevención: boot assertion</h3>
        <p>
          En <code>main.ts</code>, <strong>antes de <code>app.listen()</code></strong>, se hace
          polling con <code>QueueHealthService.check()</code> hasta{' '}
          <code>BOOT_QUEUE_TIMEOUT_MS</code> (default 30s). Si tras el timeout alguna queue
          sigue no-OK:
        </p>
        <ul>
          <li>Log detallado con qué queues fallan y por qué (<code>queue_not_registered</code>, <code>paused: true</code>, <code>clientStatus: 'reconnecting'</code>).</li>
          <li><code>app.close()</code> para liberar recursos.</li>
          <li><code>process.exit(1)</code> — el supervisor reinicia.</li>
        </ul>
        <p>
          <strong>Previene el caso más silencioso</strong>: un <code>@Processor</code> olvidado
          en <code>providers</code> → queue sin worker → jobs acumulándose en un agujero negro
          sin que nadie se entere. Ahora el proceso ni siquiera llega a aceptar tráfico.
        </p>
        <p>
          Kill-switch <code>SKIP_BOOT_QUEUE_ASSERT=true</code> para tests locales o situaciones
          donde quieras arrancar sin todas las queues.
        </p>

        <h3>Capa 3 — Recuperación automática</h3>
        <p>
          Dos mecanismos complementarios:
        </p>
        <p>
          <strong>3a · <code>QueueAutoHealService</code></strong> — cron cada 30s que trata
          casos transitorios sin reiniciar el contenedor:
        </p>
        <ul>
          <li>Queue pausada accidentalmente → <code>queue.resume()</code> + log.</li>
          <li>Trackeo de transiciones en <code>queue.client.status</code> (ready ↔ reconnecting) con logs solo en los cambios, no ruido continuo.</li>
          <li>Respeta 60s de warmup desde <code>onModuleInit</code>.</li>
          <li><strong>No</strong> intenta instanciar processors ausentes — eso ya lo cubre la capa 2.</li>
        </ul>
        <p>
          <strong>3b · Supervisor del proceso</strong> — si <code>/healthz</code> devuelve 503
          sostenido o el proceso muere:
        </p>
        <ul>
          <li><strong>Docker</strong>: <code>restart: unless-stopped</code> + healthcheck apuntando a <code>/healthz</code>.</li>
          <li><strong>PM2</strong>: <code>autorestart: true</code> + <code>exp_backoff_restart_delay</code>.</li>
          <li><strong>systemd</strong>: <code>Restart=always</code>.</li>
        </ul>
        <p>
          <strong>Escalado:</strong> si necesitas más throughput, sube{' '}
          <code>concurrency</code> en el <code>@Processor</code> antes de clonar procesos. Bull
          es seguro con múltiples instancias del mismo servicio apuntando al mismo Redis — los
          locks evitan que dos workers procesen el mismo job.
        </p>

        <h3>Capa 4 — Reparación manual: <code>/ops/queues</code></h3>
        <p>
          Endpoints <strong>separados del <code>/healthz</code></strong> por diseño (el
          healthcheck es GET idempotente; estos son POSTs con efectos). Autenticados con{' '}
          <code>OpsAuthGuard</code> (header <code>X-Ops-Token</code> vs env{' '}
          <code>OPS_QUEUE_TOKEN</code>, fail-closed si el env no está seteado):
        </p>
        <ul>
          <li><code>POST /ops/queues/:name/resume</code> — si una queue quedó pausada fuera del patrón del auto-heal.</li>
          <li><code>POST /ops/queues/:name/pause</code> — para mantenimiento manual.</li>
          <li><code>POST /ops/queues/:name/retry-failed</code> — reintentar todos los jobs failed (útil tras arreglar un bug).</li>
        </ul>
        <p>
          No exponen registro de queues nuevas ni instanciación de processors — esos casos son
          bugs de código que deben reventar en bootstrap, no repararse en caliente.
        </p>

        <h3>Commits en <code>ZAZPAY/gateway#4</code></h3>
        <ul>
          <li>
            <code>06eee2e</code> —{' '}
            <a href="https://github.com/ZAZPAY/gateway/pull/4" target="_blank" rel="noopener noreferrer">
              feat(queues): resilient Bull Redis connection, bounded retries, deep healthz
            </a>
            {' '}— cubre la capa 1 (<code>/healthz</code>, <code>DEFAULT_BULL_JOB_OPTIONS</code>,{' '}
            <code>buildBullQueueOptions()</code>).
          </li>
          <li>
            <code>019803a</code> — feat(queues): boot assertion, auto-heal cron and ops endpoints
            — cubre las capas 2, 3a y 4.
          </li>
        </ul>

      </Modal>
    </div>
  )
}
