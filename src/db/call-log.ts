import { istDate } from '../market/dates.ts';
import {
  AccessDeniedError,
  BudgetExhaustedError,
  systemClock,
  type Admission,
  type Clock,
  type McpRequest,
  type RequestGate,
} from '../mcp/polite-fetch.ts';
import type { Db } from './client.ts';

/** The backfill alone is outside the daily budget: it is started by hand, after showing what it will cost. */
export const BACKFILL_JOB = 'backfill';

export interface CallLogOptions {
  /** Who is calling. Shown in the log. */
  job: string;
  /** Requests a day for everything except the backfill, counted in Indian time. */
  dailyBudget: number;
  minIntervalMs: number;
  clock?: Clock;
}

/** How NSE says that we are too fast: "too many requests", and its firewall's block. */
export const PUSHES_BACK = [429, 403];

/** How long to make no calls after a refusal. Doubles while the refusals continue. */
const FIRST_COOLDOWN_MS = 15 * 60_000;
const LONGEST_COOLDOWN_MS = 4 * 60 * 60_000;

/**
 * Records every request to NSE and decides when the next one may go out.
 *
 * All of it is read from the log itself, so the pacing, the budget and the pause
 * after a refusal survive a restart and hold between two programs running at once.
 */
export class CallLog implements RequestGate {
  private readonly clock: Clock;
  private notBefore = 0;
  /**
   * Calls allowed today. A run may set another budget for itself: it is not stored, so the next run starts with the
   * usual one again, and so does this one as soon as NSE pushes back.
   */
  budget: number;

  constructor(
    private readonly db: Db,
    private readonly options: CallLogOptions,
  ) {
    this.clock = options.clock ?? systemClock;
    this.budget = options.dailyBudget;
  }


  async admit(request: McpRequest): Promise<Admission> {
    for (;;) {
      // Checked again after every wait, because another call may have been refused meanwhile.
      const refusal = await this.refusal();
      if (refusal) throw refusal;
      await this.checkBudget();

      const wait = Math.max(this.notBefore, (await this.lastSentAt()) + this.options.minIntervalMs) - this.clock.now();
      if (wait > 0) {
        await this.clock.sleep(wait);
        continue;
      }
      const id = await this.record(request);
      if (id !== undefined) return this.admission(id);
    }
  }

  pause(ms: number): void {
    this.notBefore = Math.max(this.notBefore, this.clock.now() + ms);
  }

  async refusal(): Promise<AccessDeniedError | undefined> {
    const answered = await this.db.mcpCall.findMany({
      where: { httpStatus: { not: null } },
      orderBy: { id: 'desc' },
      take: 6,
      select: { httpStatus: true, sentAt: true },
    });
    const firstOther = answered.findIndex((call) => call.httpStatus !== 403);
    const inARow = firstOther === -1 ? answered.length : firstOther;
    if (inARow === 0) return undefined;

    const cooldown = Math.min(LONGEST_COOLDOWN_MS, FIRST_COOLDOWN_MS * 2 ** (inARow - 1));
    const retryAt = answered[0]!.sentAt.getTime() + cooldown;
    return this.clock.now() < retryAt ? new AccessDeniedError(new Date(retryAt), this.clock.now()) : undefined;
  }

  /** NSE reports most failures inside a successful reply, which the HTTP layer cannot see. */
  async recordToolError(request: Pick<McpRequest, 'tool' | 'args'>, message: string): Promise<void> {
    const last = await this.db.mcpCall.findFirst({ where: { tool: request.tool, args: request.args }, orderBy: { id: 'desc' } });
    if (last) await this.db.mcpCall.update({ where: { id: last.id }, data: { error: message } });
  }

  /** Requests counted against today's budget. */
  usedToday(): Promise<number> {
    return this.db.mcpCall.count({ where: { day: istDate(this.clock.now()), job: { not: BACKFILL_JOB } } });
  }

  private async checkBudget(): Promise<void> {
    if (this.options.job === BACKFILL_JOB) return;
    const used = await this.usedToday();
    if (used < this.budget) return;
    throw new BudgetExhaustedError(`Today's budget of ${this.budget} calls to NSE is used up. It starts again at midnight, Indian time.`);
  }

  private async lastSentAt(): Promise<number> {
    const { _max } = await this.db.mcpCall.aggregate({ _max: { sentAt: true } });
    return _max.sentAt?.getTime() ?? -Infinity;
  }

  /** One statement, so of two programs that wake up together only one gets the slot and the budget cannot be overrun. */
  private async record({ server, method, tool, args }: McpRequest): Promise<number | undefined> {
    const { job, minIntervalMs } = this.options;
    const now = this.clock.now();
    const day = istDate(now);
    const rows = await this.db.$queryRaw<{ id: number }[]>`
      INSERT INTO mcp_call_log (sent_at, day, job, server, method, tool, args)
      SELECT ${new Date(now)}, ${day}, ${job}, ${server}, ${method}, ${tool ?? null}, ${args ?? null}
      WHERE NOT EXISTS (SELECT 1 FROM mcp_call_log WHERE sent_at > ${new Date(now - minIntervalMs)})
        AND (${job} = ${BACKFILL_JOB} OR (SELECT count(*) FROM mcp_call_log WHERE day = ${day} AND job <> ${BACKFILL_JOB}) < ${this.budget})
      RETURNING id`;
    return rows[0]?.id;
  }

  private admission(id: number): Admission {
    const sentAt = this.clock.now();
    return {
      settle: async (outcome) => {
        if ('status' in outcome && PUSHES_BACK.includes(outcome.status)) this.budget = this.options.dailyBudget;
        await this.db.mcpCall.update({
          where: { id },
          data: {
            durationMs: this.clock.now() - sentAt,
            ...('status' in outcome ? { httpStatus: outcome.status } : { error: outcome.error }),
          },
        });
      },
    };
  }
}
