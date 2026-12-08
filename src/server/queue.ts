import { randomUUID } from "node:crypto";

export type JobState = "queued" | "running" | "done" | "failed";
export interface Job<I, O> {
  id: string;
  name: string;
  input: I;
  state: JobState;
  attempts: number;
  result?: O;
  error?: string;
  /** Free-form progress label the processor can update (e.g. 'research', 'writing'). */
  stage?: string;
  createdAt: number;
  finishedAt?: number;
}

/**
 * Minimal in-process job queue with concurrency + retries, so one-beat-per-job rendering works
 * out of the box. Same shape as BullMQ (Queue.add / Worker processor / job state): to scale out,
 * replace this class with BullMQ on Redis (or Temporal/Celery) — callers don't change.
 */
export class JobQueue<I, O> {
  private jobs = new Map<string, Job<I, O>>();
  private pending: Job<I, O>[] = [];
  private active = 0;

  constructor(
    private processor: (input: I, job: Job<I, O>) => Promise<O>,
    private opts = { concurrency: 4, attempts: 2 },
  ) {}

  add(name: string, input: I): Job<I, O> {
    const job: Job<I, O> = { id: randomUUID(), name, input, state: "queued", attempts: 0, createdAt: Date.now() };
    this.jobs.set(job.id, job);
    this.pending.push(job);
    this.pump();
    return job;
  }

  get(id: string) {
    return this.jobs.get(id);
  }

  private pump() {
    while (this.active < this.opts.concurrency && this.pending.length) {
      const job = this.pending.shift()!;
      this.active++;
      job.state = "running";
      job.attempts++;
      this.processor(job.input, job)
        .then((r) => {
          job.result = r;
          job.state = "done";
          job.finishedAt = Date.now();
        })
        .catch((e: unknown) => {
          job.error = e instanceof Error ? e.message : String(e);
          if (job.attempts < this.opts.attempts) {
            job.state = "queued";
            this.pending.push(job);
          } else {
            job.state = "failed";
            job.finishedAt = Date.now();
          }
        })
        .finally(() => {
          this.active--;
          this.pump();
        });
    }
  }
}
