import cron, { ScheduledTask } from 'node-cron';
import { childLogger } from '../logger/index.js';
import { supabase } from '../database/client.js';

const log = childLogger('scheduler');

interface Job {
  name: string;
  cron: string;
  handler: () => Promise<void>;
  task?: ScheduledTask;
  running: boolean;
  lastRunAt?: Date;
  lastStatus?: 'success' | 'failed';
  lastError?: string;
}

class SchedulerImpl {
  private jobs = new Map<string, Job>();
  private enabled = true;

  register(name: string, cronExpr: string, handler: () => Promise<void>) {
    if (this.jobs.has(name)) {
      log.warn({ name }, 'Overwriting existing job');
      this.jobs.get(name)?.task?.stop();
    }
    if (!cron.validate(cronExpr)) {
      throw new Error(`Invalid cron expression for ${name}: ${cronExpr}`);
    }
    const job: Job = { name, cron: cronExpr, handler, running: false };
    this.jobs.set(name, job);
    log.info({ name, cron: cronExpr }, 'Registered job');
  }

  start() {
    if (!this.enabled) {
      log.info('Scheduler disabled, not starting jobs');
      return;
    }
    for (const job of this.jobs.values()) {
      job.task = cron.schedule(job.cron, () => this.tick(job), { scheduled: true, timezone: 'UTC' });
      log.info({ name: job.name, cron: job.cron }, 'Scheduled job started');
    }
  }

  stop() {
    for (const job of this.jobs.values()) {
      job.task?.stop();
    }
    log.info('All scheduled jobs stopped');
  }

  setEnabled(v: boolean) {
    this.enabled = v;
  }

  async runNow(name: string): Promise<{ ok: boolean; error?: string }> {
    const job = this.jobs.get(name);
    if (!job) return { ok: false, error: 'unknown job' };
    if (job.running) return { ok: false, error: 'already running' };
    await this.tick(job);
    return { ok: !job.lastError, error: job.lastError };
  }

  private async tick(job: Job) {
    if (job.running) {
      log.warn({ name: job.name }, 'Skipping overlapping run');
      return;
    }
    job.running = true;
    const started = new Date();
    let logRow: string | null = null;
    try {
      const { data } = await supabase
        .from('scheduler_logs')
        .insert({ job_name: job.name, scheduled_at: started.toISOString(), started_at: started.toISOString(), status: 'running' })
        .select('id')
        .single();
      logRow = data?.id ?? null;
    } catch {
      // best-effort
    }
    try {
      await job.handler();
      job.lastStatus = 'success';
      job.lastError = undefined;
      job.lastRunAt = new Date();
      if (logRow) {
        await supabase
          .from('scheduler_logs')
          .update({ completed_at: new Date().toISOString(), status: 'success' })
          .eq('id', logRow);
      }
    } catch (err) {
      const message = (err as Error).message;
      job.lastStatus = 'failed';
      job.lastError = message;
      job.lastRunAt = new Date();
      log.error({ name: job.name, err: message }, 'Job failed');
      if (logRow) {
        await supabase
          .from('scheduler_logs')
          .update({ completed_at: new Date().toISOString(), status: 'failed', error: message })
          .eq('id', logRow);
      }
    } finally {
      job.running = false;
    }
  }

  status() {
    return Array.from(this.jobs.values()).map((j) => ({
      name: j.name,
      cron: j.cron,
      running: j.running,
      lastRunAt: j.lastRunAt?.toISOString(),
      lastStatus: j.lastStatus,
      lastError: j.lastError,
    }));
  }
}

export const scheduler = new SchedulerImpl();
