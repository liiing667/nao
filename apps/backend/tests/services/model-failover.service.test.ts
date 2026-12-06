import '../../src/env';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { FallbackChannelQueue, ModelFailoverService } from '../../src/services/model-failover.service';
import type { TokenUsage } from '../../src/types/chat';
import {
	ModelFailoverCancelledError,
	type ModelFailoverSettings,
	type ModelFailoverTarget,
	normalizeModelFailoverSettings,
} from '../../src/types/model-failover';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDb } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDb() };
});

vi.mock('../../src/utils/logger', () => import('../helpers/logger-mock'));

const PROJECT_ID = 'model-failover-project';
const USER_ID = 'model-failover-user';
const CHANNEL_KEY = 'openaiCompatible:backup-config';

const usage: TokenUsage = {
	inputTotalTokens: 100,
	inputNoCacheTokens: 100,
	inputCacheReadTokens: 0,
	inputCacheWriteTokens: 0,
	outputTotalTokens: 25,
	outputTextTokens: 25,
	outputReasoningTokens: 0,
	totalTokens: 125,
};

const settings: ModelFailoverSettings = {
	enabled: true,
	fallback: { provider: 'openaiCompatible', modelId: 'backup-model', llmConfigId: 'backup-config' },
	timeoutMs: 40,
	maxConcurrency: 1,
	queueTimeoutMs: 1_000,
};

const primaryTarget: ModelFailoverTarget = {
	provider: 'openaiCompatible',
	modelId: 'primary-timeout-model',
	llmConfigId: 'primary-config',
	role: 'primary',
};

const fallbackTarget: ModelFailoverTarget = {
	provider: 'openaiCompatible',
	modelId: 'backup-model',
	llmConfigId: 'backup-config',
	role: 'fallback',
};

beforeAll(async () => {
	await db.insert(s.user).values({ id: USER_ID, name: 'Failover User', email: 'failover@example.com' });
	await db
		.insert(s.project)
		.values({ id: PROJECT_ID, name: 'Failover Project', type: 'local', path: '/tmp/failover-project' });
});

describe('ModelFailoverService', () => {
	it('records a timed-out primary, a successful fallback, usage and idempotent billing', async () => {
		const service = new ModelFailoverService();
		const onUpdate = vi.fn();
		const execute = vi.fn(async (target: ModelFailoverTarget, context: { signal: AbortSignal }) => {
			if (target.role === 'primary') {
				return await new Promise<never>((_resolve, reject) => {
					const timer = setTimeout(() => reject(new Error('primary did not return')), 1_000);
					context.signal.addEventListener(
						'abort',
						() => {
							clearTimeout(timer);
							reject(new DOMException('Timed out', 'AbortError'));
						},
						{ once: true },
					);
				});
			}
			return {
				value: 'backup answer',
				usage,
				cost: { inputNoCache: 0.001, output: 0.0015, totalCost: 0.0025 },
				providerRequestId: 'backup-request-1',
			};
		});

		const result = await service.runChain({
			projectId: PROJECT_ID,
			userId: USER_ID,
			chatId: 'chat-failover',
			messageId: 'message-failover',
			requested: primaryTarget,
			targets: [primaryTarget, fallbackTarget],
			settings,
			onUpdate,
			execute,
		});

		expect(result.cancelled).toBe(false);
		expect(result.success?.target.modelId).toBe('backup-model');
		expect(result.run.status).toBe('succeeded');
		expect(result.run.selected).toMatchObject({ provider: 'openaiCompatible', modelId: 'backup-model' });
		expect(result.run.attempts).toHaveLength(2);

		const [primaryAttempt, fallbackAttempt] = result.run.attempts;
		expect(primaryAttempt.status).toBe('timed_out');
		expect(primaryAttempt.errorCode).toBe('MODEL_TIMEOUT');
		expect(primaryAttempt.channelKey).toBe('openaiCompatible:primary-config');
		expect(fallbackAttempt.status).toBe('succeeded');
		expect(fallbackAttempt.billingStatus).toBe('billable');
		expect(fallbackAttempt.usage?.totalTokens).toBe(125);
		expect(fallbackAttempt.cost?.totalCost).toBe(0.0025);
		expect(fallbackAttempt.providerRequestId).toBe('backup-request-1');
		expect(onUpdate).toHaveBeenCalled();

		const settledFirst = await service.settleBilling({
			attemptId: fallbackAttempt.id,
			messageId: 'message-failover',
			usage,
			cost: { totalCost: 0.0025 },
		});
		const settledSecond = await service.settleBilling({
			attemptId: fallbackAttempt.id,
			messageId: 'message-failover',
			usage,
			cost: { totalCost: 0.0025 },
		});

		expect(settledFirst?.billingStatus).toBe('billed');
		expect(settledFirst?.billingKey).toBe('chat-message:message-failover');
		expect(settledSecond?.billingStatus).toBe('billed');
		expect(settledSecond?.billingKey).toBe('chat-message:message-failover');

		const storedRun = await service.getRun(result.run.id);
		expect(storedRun?.attempts.map((attempt) => attempt.status)).toEqual(['timed_out', 'succeeded']);
		const storedFallback = storedRun?.attempts[1];
		expect(storedFallback?.billingMessageId).toBe('message-failover');
	});

	it('distinguishes a real queue wait from terminal cancellation and releases the slot', async () => {
		const queue = new FallbackChannelQueue();
		const service = new ModelFailoverService(queue);
		let resolveFirst: ((output: { value: string }) => void) | undefined;
		const execute = vi.fn(async () => ({
			value: await new Promise<string>((resolve) => {
				resolveFirst = resolve;
			}),
		}));
		const secondAbort = new AbortController();

		const firstChain = service.runChain({
			projectId: PROJECT_ID,
			userId: USER_ID,
			chatId: 'chat-queue-',
			requested: fallbackTarget,
			targets: [fallbackTarget],
			settings,
			queue,
			execute,
		});

		await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
		expect(queue.snapshot(CHANNEL_KEY)).toMatchObject({ active: 1, queued: 0, limit: 1 });

		const secondChain = service.runChain({
			projectId: PROJECT_ID,
			userId: USER_ID,
			chatId: 'chat-queue-2',
			requested: fallbackTarget,
			targets: [fallbackTarget],
			settings,
			queue,
			signal: secondAbort.signal,
			execute,
		});

		await vi.waitFor(() => expect(queue.snapshot(CHANNEL_KEY)).toMatchObject({ active: 1, queued: 1 }));
		const waitingRuns = await service.listRuns(PROJECT_ID, 10);
		const waitingAttempt = waitingRuns
			.flatMap((run) => run.attempts)
			.find((attempt) => attempt.chatId === 'chat-queue-2');
		expect(waitingAttempt?.status).toBe('waiting');
		expect(waitingAttempt?.queuePosition).toBe(1);

		secondAbort.abort();
		const secondResult = await secondChain;
		expect(secondResult.cancelled).toBe(true);
		expect(secondResult.run.status).toBe('cancelled');
		const cancelledRun = await service.getRun(secondResult.run.id);
		expect(cancelledRun?.attempts[0].status).toBe('cancelled');
		expect(cancelledRun?.attempts[0].errorCode).toBe('CANCELLED');
		expect(queue.snapshot(CHANNEL_KEY)).toMatchObject({ active: 1, queued: 0 });

		resolveFirst?.({ value: 'first backup answer' });
		const firstResult = await firstChain;
		expect(firstResult.success?.output.value).toBe('first backup answer');
		await vi.waitFor(() => expect(queue.snapshot(CHANNEL_KEY).active).toBe(0));

		const cancelledAudit = await service.getRun(secondResult.run.id);
		expect(cancelledAudit?.attempts).toHaveLength(1);
		expect(cancelledAudit?.attempts[0].status).toBe('cancelled');
	});

	it('removes a cancelled waiter from the FIFO queue', async () => {
		const queue = new FallbackChannelQueue();
		const firstLease = await queue.acquire(CHANNEL_KEY, { limit: 1 });
		const aborted = new AbortController();
		const cancelledAcquisition = queue.acquire(CHANNEL_KEY, { limit: 1, signal: aborted.signal });
		await vi.waitFor(() => expect(queue.snapshot(CHANNEL_KEY).queued).toBe(1));

		aborted.abort();
		await expect(cancelledAcquisition).rejects.toBeInstanceOf(ModelFailoverCancelledError);
		expect(queue.snapshot(CHANNEL_KEY).queued).toBe(0);

		firstLease.release();
		expect(queue.snapshot(CHANNEL_KEY).active).toBe(0);
	});

	it('normalizes persisted settings and environment overrides', () => {
		expect(
			normalizeModelFailoverSettings(
				{ enabled: true, fallback: fallbackTarget, timeoutMs: 1, maxConcurrency: 99 },
				{},
			),
		).toMatchObject({ enabled: true, timeoutMs: 250, maxConcurrency: 16 });
		expect(
			normalizeModelFailoverSettings(null, {
				NAO_MODEL_FAILOVER_ENABLED: 'true',
				NAO_MODEL_FAILOVER_FALLBACK_PROVIDER: 'openai',
				NAO_MODEL_FAILOVER_FALLBACK_MODEL_ID: 'gpt-test',
				NAO_MODEL_FAILOVER_TIMEOUT_MS: '250',
				NAO_MODEL_FAILOVER_MAX_CONCURRENCY: '3',
			}),
		).toMatchObject({
			enabled: true,
			fallback: { provider: 'openai', modelId: 'gpt-test' },
			timeoutMs: 250,
			maxConcurrency: 3,
		});
	});
});
