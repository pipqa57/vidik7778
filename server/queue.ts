import { db } from "./db.ts";
import { eventBus } from "./events.ts";
import type { JobPool, JobRecord } from "../src/types/studio.ts";

export interface JobContext {
  jobId: string;
  signal: AbortSignal;
  progress: (fraction: number, stage?: string) => void;
  log: (line: string) => void;
}

type JobRunner = (ctx: JobContext) => Promise<void>;

interface QueuedTask {
  job: JobRecord;
  runner: JobRunner;
}

const POOL_CONCURRENCY: Record<JobPool, number> = {
  analysis: 1,
  media: 2,
  render: 1,
};

class PersistentJobQueue {
  private queues: Record<JobPool, QueuedTask[]> = {
    analysis: [],
    media: [],
    render: [],
  };
  private activeCount: Record<JobPool, number> = {
    analysis: 0,
    media: 0,
    render: 0,
  };
  private controllers = new Map<string, AbortController>();

  enqueue(input: {
    pool: JobPool;
    type: string;
    entityId: string;
    entityTitle: string;
    runner: JobRunner;
  }): JobRecord {
    const job = db.createJob({
      pool: input.pool,
      type: input.type,
      entityId: input.entityId,
      entityTitle: input.entityTitle,
    });
    this.queues[input.pool].push({ job, runner: input.runner });
    this.emitSnapshot(job);
    this.pump(input.pool);
    return job;
  }

  cancel(jobId: string): JobRecord | null {
    const existing = db.getJob(jobId);
    if (!existing) return null;

    // Remove from pending pool if queued
    for (const pool of ["analysis", "media", "render"] as JobPool[]) {
      const idx = this.queues[pool].findIndex((t) => t.job.id === jobId);
      if (idx >= 0) {
        this.queues[pool].splice(idx, 1);
      }
    }

    const ctrl = this.controllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
      this.controllers.delete(jobId);
    }

    const updated = db.updateJob(jobId, {
      status: "cancelled",
      stage: "Отменено",
      finishedAt: new Date().toISOString(),
    });
    if (updated) this.emitSnapshot(updated);
    return updated;
  }

  private pump(pool: JobPool): void {
    while (this.activeCount[pool] < POOL_CONCURRENCY[pool] && this.queues[pool].length > 0) {
      const task = this.queues[pool].shift()!;
      const cur = db.getJob(task.job.id);
      if (!cur || cur.status === "cancelled") continue;

      this.activeCount[pool] += 1;
      const ctrl = new AbortController();
      this.controllers.set(task.job.id, ctrl);

      const running = db.updateJob(task.job.id, {
        status: "running",
        stage: "Запуск…",
        progress: 0.02,
      });
      if (running) this.emitSnapshot(running);

      const logs: string[] = [];
      let lastProgressEmit = 0;

      const ctx: JobContext = {
        jobId: task.job.id,
        signal: ctrl.signal,
        progress: (fraction, stage) => {
          const clamped = Math.max(0, Math.min(1, fraction));
          const now = Date.now();
          if (stage || clamped === 1 || now - lastProgressEmit > 160) {
            lastProgressEmit = now;
            const upd = db.updateJob(task.job.id, {
              progress: Number(clamped.toFixed(3)),
              ...(stage ? { stage } : {}),
            });
            if (upd) eventBus.emit("job_updated", upd);
          }
        },
        log: (line) => {
          const stamp = new Date().toLocaleTimeString("ru-RU", { hour12: false });
          const formatted = `[${stamp}] ${line}`;
          logs.push(formatted);
          if (logs.length > 120) logs.shift();
          db.updateJob(task.job.id, { logs });
          eventBus.emit("job_log", { jobId: task.job.id, line: formatted });
        },
      };

      void task
        .runner(ctx)
        .then(() => {
          if (ctrl.signal.aborted) return;
          const done = db.updateJob(task.job.id, {
            status: "done",
            stage: "Готово",
            progress: 1,
            finishedAt: new Date().toISOString(),
            logs,
          });
          if (done) this.emitSnapshot(done);
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          const msg = err instanceof Error ? err.message : String(err);
          const failed = db.updateJob(task.job.id, {
            status: "error",
            stage: "Ошибка",
            errorText: msg.slice(0, 600),
            finishedAt: new Date().toISOString(),
            logs,
          });
          if (failed) this.emitSnapshot(failed);
        })
        .finally(() => {
          this.controllers.delete(task.job.id);
          this.activeCount[pool] = Math.max(0, this.activeCount[pool] - 1);
          this.pump(pool);
        });
    }
  }

  private emitSnapshot(updatedJob: JobRecord): void {
    eventBus.emit("job_updated", updatedJob);
    eventBus.emit("queue_snapshot", {
      jobs: db.listJobs(40),
      active: { ...this.activeCount },
      pending: {
        analysis: this.queues.analysis.length,
        media: this.queues.media.length,
        render: this.queues.render.length,
      },
    });
  }

  getPoolsState() {
    return {
      active: { ...this.activeCount },
      pending: {
        analysis: this.queues.analysis.length,
        media: this.queues.media.length,
        render: this.queues.render.length,
      },
    };
  }
}

export const jobQueue = new PersistentJobQueue();
