import { z } from 'zod/v4';

import { modelFailoverService } from '../services/model-failover.service';
import { projectProtectedProcedure } from './trpc';

export const modelFailoverRoutes = {
	getByChat: projectProtectedProcedure
		.input(z.object({ chatId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			const run = await modelFailoverService.getRunByChat(input.chatId);
			if (!run || run.projectId !== ctx.project.id) {
				return null;
			}
			return run;
		}),

	listRecent: projectProtectedProcedure
		.input(
			z
				.object({
					limit: z.number().int().min(1).max(100).optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			const runs = await modelFailoverService.listRuns(ctx.project.id, input?.limit ?? 20);
			const attempts = runs.flatMap((run) => run.attempts);
			return {
				runs,
				counts: {
					total: attempts.length,
					succeeded: attempts.filter((attempt) => attempt.status === 'succeeded').length,
					timedOut: attempts.filter((attempt) => attempt.status === 'timed_out').length,
					failed: attempts.filter((attempt) => attempt.status === 'failed').length,
					cancelled: attempts.filter((attempt) => attempt.status === 'cancelled').length,
					waiting: attempts.filter((attempt) => attempt.status === 'waiting' || attempt.status === 'queued')
						.length,
					running: attempts.filter((attempt) => attempt.status === 'running').length,
				},
				estimatedCostUsd: roundCost(
					attempts.reduce((total, attempt) => total + (attempt.cost?.totalCost ?? attempt.costUsd ?? 0), 0),
				),
				billedCostUsd: roundCost(
					attempts
						.filter((attempt) => attempt.billingStatus === 'billed')
						.reduce((total, attempt) => total + (attempt.cost?.totalCost ?? attempt.costUsd ?? 0), 0),
				),
			};
		}),
};

function roundCost(value: number): number {
	return Math.round(value * 1_000_000) / 1_000_000;
}
