import {
	listModelFailoverAttemptsByRun,
	listModelFailoverRuns,
	createModelFailoverAttempt,
	createModelFailoverRun,
	getModelFailoverRunById,
	getModelFailoverAttemptById,
	getLatestModelFailoverRunByChat,
	updateModelFailoverAttempt,
	updateModelFailoverRun,
} from '../queries/model-failover.queries';
import type { DBModelFailoverAttempt, DBModelFailoverRun } from '../db/abstractSchema';
import type { TokenCost, TokenUsage } from '../types/chat';
import {
	ModelFailoverCancelledError,
	ModelFailoverTimeoutError,
	type ModelFailoverAttempt,
	type ModelFailoverAttemptStatus,
	type ModelFailoverBillingStatus,
	type ModelFailoverRun,
	type ModelFailoverRunStatus,
	type ModelFailoverSettings,
	type ModelFailoverTarget,
	modelFailoverChannelKey,
} from '../types/model-failover';
import { logger } from '../utils/logger';

export interface ChannelLease {
	release: () => void;
}

interface QueueWaiter {
	limit: number;
	signal: AbortSignal | undefined;
	onPosition?: (position: number) => void;
	resolve: (lease: ChannelLease) => void;
	reject: (error: unknown) => void;
	removeAbortListener: () => void;
}

export class FallbackChannelQueue {
	private readonly activeCounts = new Map<string, number>();
	private readonly limits = new Map<string, number>();
	private readonly waiters = new Map<string, QueueWaiter[]>();

	acquire(
		channelKey: string,
		options: {
			limit: number;
			signal?: AbortSignal;
			onPosition?: (position: number) => void;
		},
	): Promise<ChannelLease> {
		this.limits.set(channelKey, options.limit);
		return new Promise<ChannelLease>((resolve, reject) => {
			const onAbort = () => {
				const queue = this.waiters.get(channelKey) ?? [];
				const index = queue.findIndex((waiter) => waiter === waiterRef);
				if (index !== -1) {
					queue.splice(index, 1);
					this.notifyPositions(channelKey);
					reject(new ModelFailoverCancelledError());
				}
			};
			const waiterRef: QueueWaiter = {
				limit: options.limit,
				signal: options.signal,
				onPosition: options.onPosition,
				resolve,
				reject,
				removeAbortListener: () => options.signal?.removeEventListener('abort', onAbort),
			};
			options.signal?.addEventListener('abort', onAbort, { once: true });
			const queue = this.waiters.set(channelKey, this.waiters.get(channelKey) ?? []).get(channelKey)!;
			queue.push(waiterRef);
			this.pump(channelKey);
		});
	}

	snapshot(channelKey: string): { active: number; queued: number; limit: number } {
		return {
			active: this.activeCounts.get(channelKey) ?? 0,
			queued: this.waiters.get(channelKey)?.length ?? 0,
			limit: this.limits.get(channelKey) ?? 1,
		};
	}

	private pump(channelKey: string): void {
		const limit = this.limits.get(channelKey) ?? 1;
		while ((this.activeCounts.get(channelKey) ?? 0) < limit) {
			const queue = this.waiters.get(channelKey);
			const waiter = queue?.shift();
			if (!waiter) {
				break;
			}
			waiter.removeAbortListener();
			this.activeCounts.set(channelKey, (this.activeCounts.get(channelKey) ?? 0) + 1);
			let released = false;
			const lease: ChannelLease = {
				release: () => {
					if (released) {
						return;
					}
					released = true;
					const active = Math.max(0, (this.activeCounts.get(channelKey) ?? 1) - 1);
					this.activeCounts.set(channelKey, active);
					this.pump(channelKey);
				},
			};
			waiter.resolve(lease);
			this.notifyPositions(channelKey);
		}
	}

	private notifyPositions(channelKey: string): void {
		const queue = this.waiters.get(channelKey) ?? [];
		queue.forEach((waiter, index) => waiter.onPosition?.(index + 1));
	}
}

export const fallbackChannelQueue = new FallbackChannelQueue();

export interface AttemptExecutionContext {
	attemptId: string;
	sequence: number;
	timeoutMs: number;
	signal: AbortSignal;
	recordUsage: (usage: TokenUsage, cost?: TokenCost) => Promise<void>;
	recordProviderRequestId: (providerRequestId: string) => Promise<void>;
}

export interface AttemptExecutionOutput<T> {
	value: T;
	usage?: TokenUsage | null;
	cost?: TokenCost | null;
	providerRequestId?: string | null;
	cleanup?: () => void | Promise<void>;
}

export interface RunChainInput<T> {
	projectId: string;
	chatId?: string;
	messageId?: string;
	userId?: string;
	source?: string;
	requested: ModelFailoverTarget;
	targets: ModelFailoverTarget[];
	settings: ModelFailoverSettings;
	signal?: AbortSignal;
	queue?: FallbackChannelQueue;
	onUpdate?: (run: ModelFailoverRun) => void | Promise<void>;
	beforeAttempt?: (target: ModelFailoverTarget) => Promise<void>;
	execute: (target: ModelFailoverTarget, context: AttemptExecutionContext) => Promise<AttemptExecutionOutput<T>>;
}

export interface SuccessfulChain<T> {
	run: ModelFailoverRun;
	target: ModelFailoverTarget;
	attempt: ModelFailoverAttempt;
	output: AttemptExecutionOutput<T>;
	releaseResources: () => Promise<void>;
}

export interface ChainResult<T> {
	run: ModelFailoverRun;
	success: SuccessfulChain<T> | null;
	cancelled: boolean;
	error: unknown;
}

export class ModelFailoverService {
	constructor(private readonly queue: FallbackChannelQueue = fallbackChannelQueue) {}

	async getRun(runId: string): Promise<ModelFailoverRun | null> {
		const row = await getModelFailoverRunById(runId);
		if (!row) {
			return null;
		}
		const attempts = await listModelFailoverAttemptsByRun(runId);
		return toRunDto(row, attempts);
	}

	async getRunByChat(chatId: string): Promise<ModelFailoverRun | null> {
		const row = await getLatestModelFailoverRunByChat(chatId);
		return row ? this.getRun(row.id) : null;
	}

	async listRuns(projectId: string, limit = 20, chatId?: string): Promise<ModelFailoverRun[]> {
		const rows = await listModelFailoverRuns(projectId, { limit, chatId });
		const runs = await Promise.all(rows.map((row) => this.getRun(row.id)));
		return runs.filter((run): run is ModelFailoverRun => run !== null);
	}

	async settleBilling(input: {
		attemptId: string;
		messageId: string;
		usage?: TokenUsage | null;
		cost?: TokenCost | null;
		billingKey?: string;
	}): Promise<ModelFailoverAttempt | null> {
		const current = await getModelFailoverAttemptById(input.attemptId);
		if (!current) {
			return null;
		}
		if (current.billingStatus === 'billed') {
			return toAttemptDto(current);
		}
		const cost = input.cost ?? current.cost ?? null;
		const usage = input.usage ?? current.usage ?? null;
		const billingKey = input.billingKey ?? `chat-message:${input.messageId}`;
		const updated = await updateModelFailoverAttempt(input.attemptId, {
			billingStatus: 'billed',
			billingKey,
			billingMessageId: input.messageId,
			...(usage ? { usage } : {}),
			...(cost ? { cost, costUsd: cost.totalCost ?? current.costUsd } : {}),
		});
		return updated ? toAttemptDto(updated) : null;
	}

	async recordUsage(
		attemptId: string,
		usage: TokenUsage,
		cost?: TokenCost | null,
	): Promise<ModelFailoverAttempt | null> {
		const updated = await updateModelFailoverAttempt(attemptId, {
			usage,
			...(cost ? { cost, costUsd: cost.totalCost ?? 0 } : {}),
		});
		return updated ? toAttemptDto(updated) : null;
	}

	async recordProviderRequestId(attemptId: string, providerRequestId: string): Promise<ModelFailoverAttempt | null> {
		return this.patchAttempt(attemptId, { providerRequestId });
	}

	async markStreamAttemptTerminal(
		attemptId: string,
		outcome: { aborted: boolean; error?: unknown },
	): Promise<ModelFailoverAttempt | null> {
		const current = await getModelFailoverAttemptById(attemptId);
		if (!current || (current.status === 'succeeded' && !outcome.aborted && !outcome.error)) {
			return current ? toAttemptDto(current) : null;
		}
		const status: ModelFailoverAttemptStatus = outcome.aborted ? 'cancelled' : 'failed';
		const errorMessage =
			outcome.error instanceof Error ? outcome.error.message : outcome.error ? String(outcome.error) : null;
		return this.patchAttempt(attemptId, {
			status,
			finishedAt: new Date(),
			errorCode: outcome.aborted ? 'CANCELLED' : 'STREAM_FAILED',
			...(errorMessage ? { errorMessage: truncate(errorMessage) } : {}),
		});
	}

	async runChain<T>(input: RunChainInput<T>): Promise<ChainResult<T>> {
		const now = () => Date.now();
		const runRow = await createModelFailoverRun({
			projectId: input.projectId,
			chatId: input.chatId ?? null,
			messageId: input.messageId ?? null,
			userId: input.userId ?? null,
			source: input.source ?? 'chat',
			requestedProvider: input.requested.provider,
			requestedModelId: input.requested.modelId,
			requestedConfigId: input.requested.llmConfigId ?? null,
			status: 'running' satisfies ModelFailoverRunStatus,
			timeoutMs: input.settings.timeoutMs,
			maxConcurrency: input.settings.maxConcurrency,
			fallbackChain: input.targets
				.filter((target) => target.role === 'fallback')
				.map(({ role: _role, ...selection }) => selection),
			startedAt: new Date(),
		});

		let run = (await this.getRun(runRow.id))!;
		await emitRun(run, input.onUpdate);
		let lastError: unknown = null;

		const queue = input.queue ?? this.queue;
		for (const [index, target] of input.targets.entries()) {
			if (input.signal?.aborted) {
				run = await this.finishRun(
					run.id,
					'cancelled',
					'Run cancelled before the next attempt',
					input.onUpdate,
				);
				return { run, success: null, cancelled: true, error: input.signal.reason };
			}

			const sequence = index + 1;
			const channelKey = modelFailoverChannelKey(target);
			const attemptRow = await createModelFailoverAttempt({
				runId: run.id,
				projectId: input.projectId,
				chatId: input.chatId ?? null,
				userId: input.userId ?? null,
				sequence,
				role: target.role,
				channelKey,
				provider: target.provider,
				modelId: target.modelId,
				llmConfigId: target.llmConfigId ?? null,
				status: target.role === 'primary' ? 'running' : 'queued',
				queuePosition: null,
				concurrencyLimit: input.settings.maxConcurrency,
				startedAt: target.role === 'primary' ? new Date() : null,
				timeoutMs: input.settings.timeoutMs,
				billingStatus: 'not_billed' satisfies ModelFailoverBillingStatus,
				costUsd: 0,
			});
			let attempt = toAttemptDto(attemptRow);
			run = (await this.getRun(run.id))!;
			await emitRun(run, input.onUpdate);

			let lease: ChannelLease | undefined;
			let queueTimer: ReturnType<typeof setTimeout> | undefined;
			let attemptTimer: ReturnType<typeof setTimeout> | undefined;
			let attemptController: AbortController | undefined;
			let timedOut = false;
			let queueTimedOut = false;
			const startedAtMs = now();

			try {
				if (target.role === 'fallback') {
					const queueController = new AbortController();
					if (input.settings.queueTimeoutMs) {
						queueTimer = setTimeout(() => {
							queueTimedOut = true;
							queueController.abort(
								new ModelFailoverTimeoutError(target, input.settings.queueTimeoutMs!),
							);
						}, input.settings.queueTimeoutMs);
					}
					const queueSignal = input.signal
						? AbortSignal.any([input.signal, queueController.signal])
						: queueController.signal;
					try {
						lease = await queue.acquire(channelKey, {
							limit: input.settings.maxConcurrency,
							signal: queueSignal,
							onPosition: async (position) => {
								attempt = await this.patchAttempt(attempt.id, {
									status: 'waiting',
									queuePosition: position,
								});
								run = (await this.getRun(run.id))!;
								await emitRun(run, input.onUpdate);
							},
						});
					} finally {
						if (queueTimer) {
							clearTimeout(queueTimer);
						}
					}

					attempt = await this.patchAttempt(attempt.id, {
						status: 'running',
						queuePosition: null,
						startedAt: new Date(),
						waitMs: now() - new Date(attemptRow.createdAt).getTime(),
					});
					run = (await this.getRun(run.id))!;
					await emitRun(run, input.onUpdate);
				}

				await input.beforeAttempt?.(target);

				attemptController = new AbortController();
				const abortFromParent = () =>
					attemptController?.abort(input.signal?.reason ?? new ModelFailoverCancelledError());
				input.signal?.addEventListener('abort', abortFromParent, { once: true });
				attemptTimer = setTimeout(() => {
					timedOut = true;
					attemptController?.abort(new ModelFailoverTimeoutError(target, input.settings.timeoutMs));
				}, input.settings.timeoutMs);

				const output = await input.execute(target, {
					attemptId: attempt.id,
					sequence,
					timeoutMs: input.settings.timeoutMs,
					signal: attemptController.signal,
					recordUsage: async (usage, cost) => {
						attempt = (await this.recordUsage(attempt.id, usage, cost ?? null)) ?? attempt;
						run = (await this.getRun(run.id))!;
						await emitRun(run, input.onUpdate);
					},
					recordProviderRequestId: async (providerRequestId) => {
						attempt = (await this.recordProviderRequestId(attempt.id, providerRequestId)) ?? attempt;
						run = (await this.getRun(run.id))!;
						await emitRun(run, input.onUpdate);
					},
				});

				const finishedAtMs = now();
				const usage = output.usage ?? null;
				const cost = output.cost ?? null;
				const costUsd = cost?.totalCost ?? 0;
				attempt = await this.patchAttempt(attempt.id, {
					status: 'succeeded',
					finishedAt: new Date(finishedAtMs),
					durationMs: finishedAtMs - startedAtMs,
					...(usage ? { usage } : {}),
					...(cost ? { cost, costUsd } : {}),
					...(output.providerRequestId ? { providerRequestId: output.providerRequestId } : {}),
					billingStatus: usage ? 'billable' : 'not_billed',
				});

				const releaseResources = async () => {
					try {
						await output.cleanup?.();
					} finally {
						lease?.release();
					}
				};
				if (!output.cleanup) {
					lease?.release();
				}

				run = await this.finishRun(run.id, 'succeeded', null, input.onUpdate, target);
				run.attempts = [...run.attempts.filter((item) => item.id !== attempt.id), attempt];
				return {
					run,
					success: { run, target, attempt, output, releaseResources },
					cancelled: false,
					error: null,
				};
			} catch (error) {
				lastError = error;
				const parentCancelled = Boolean(input.signal?.aborted);
				const queueCancelled = error instanceof ModelFailoverCancelledError && !queueTimedOut;
				const cancelled = parentCancelled || (queueCancelled && !lease);
				const timeout = timedOut || error instanceof ModelFailoverTimeoutError;
				const status: ModelFailoverAttemptStatus = cancelled
					? 'cancelled'
					: queueTimedOut
					? 'failed'
					: timeout
					? 'timed_out'
					: 'failed';
				const errorCode = classifyAttemptError(error, { queueTimedOut, timedOut, cancelled });
				const errorMessage = error instanceof Error ? error.message : String(error);
				attempt = await this.patchAttempt(attempt.id, {
					status,
					finishedAt: new Date(),
					durationMs: now() - startedAtMs,
					errorCode,
					errorMessage: truncate(errorMessage),
				});
				lease?.release();
				run = (await this.getRun(run.id))!;
				await emitRun(run, input.onUpdate);

				if (cancelled) {
					run = await this.finishRun(run.id, 'cancelled', errorMessage, input.onUpdate);
					return { run, success: null, cancelled: true, error };
				}
			} finally {
				if (attemptTimer) {
					clearTimeout(attemptTimer);
				}
			}
		}

		const message = lastError instanceof Error ? lastError.message : 'All configured model attempts failed';
		run = await this.finishRun(run.id, 'failed', truncate(message), input.onUpdate);
		return { run, success: null, cancelled: false, error: lastError ?? new Error(message) };
	}

	private async patchAttempt(
		attemptId: string,
		patch: Partial<Parameters<typeof updateModelFailoverAttempt>[1]>,
	): Promise<ModelFailoverAttempt> {
		const row = await updateModelFailoverAttempt(attemptId, patch);
		if (!row) {
			throw new Error(`Model failover attempt ${attemptId} was not found`);
		}
		return toAttemptDto(row);
	}

	private async finishRun(
		runId: string,
		status: ModelFailoverRunStatus,
		errorMessage: string | null,
		onUpdate: RunChainInput<unknown>['onUpdate'],
		selected?: ModelFailoverTarget,
	): Promise<ModelFailoverRun> {
		await updateModelFailoverRun(runId, {
			status,
			errorMessage,
			finishedAt: new Date(),
			...(selected
				? {
						selectedProvider: selected.provider,
						selectedModelId: selected.modelId,
						selectedConfigId: selected.llmConfigId ?? null,
				  }
				: {}),
		});
		const run = await this.getRun(runId);
		if (!run) {
			throw new Error(`Model failover run ${runId} was not found`);
		}
		await emitRun(run, onUpdate);
		return run;
	}
}

export const modelFailoverService = new ModelFailoverService();

async function emitRun(
	run: ModelFailoverRun,
	onUpdate: ((run: ModelFailoverRun) => void | Promise<void>) | undefined,
): Promise<void> {
	if (!onUpdate) {
		return;
	}
	try {
		await onUpdate(run);
	} catch (error) {
		logger.warn('Failed to publish model failover update', {
			source: 'agent',
			context: { runId: run.id, error: String(error) },
		});
	}
}

function classifyAttemptError(
	error: unknown,
	flags: { queueTimedOut: boolean; timedOut: boolean; cancelled: boolean },
): string {
	if (flags.cancelled) {
		return 'CANCELLED';
	}
	if (flags.queueTimedOut) {
		return 'FALLBACK_QUEUE_TIMEOUT';
	}
	if (flags.timedOut || error instanceof ModelFailoverTimeoutError) {
		return 'MODEL_TIMEOUT';
	}
	if (isAbortError(error)) {
		return 'ABORTED';
	}
	return error instanceof Error && 'code' in error
		? String((error as { code?: unknown }).code ?? 'MODEL_FAILED')
		: 'MODEL_FAILED';
}

function isAbortError(error: unknown): boolean {
	return error instanceof DOMException ? error.name === 'AbortError' : error?.constructor?.name === 'AbortError';
}

function truncate(value: string, max = 1000): string {
	return value.length <= max ? value : `${value.slice(0, max)}…`;
}

function epochMs(value: Date | number | null | undefined): number | null {
	if (value === null || value === undefined) {
		return null;
	}
	return value instanceof Date ? value.getTime() : value;
}

export function toAttemptDto(row: DBModelFailoverAttempt): ModelFailoverAttempt {
	return {
		id: row.id,
		runId: row.runId,
		sequence: row.sequence,
		role: row.role,
		channelKey: row.channelKey,
		provider: row.provider,
		modelId: row.modelId,
		llmConfigId: row.llmConfigId ?? undefined,
		status: row.status,
		queuePosition: row.queuePosition,
		concurrencyLimit: row.concurrencyLimit,
		startedAt: epochMs(row.startedAt),
		finishedAt: epochMs(row.finishedAt),
		waitMs: row.waitMs,
		durationMs: row.durationMs,
		timeoutMs: row.timeoutMs,
		errorCode: row.errorCode,
		errorMessage: row.errorMessage,
		usage: row.usage ?? null,
		cost: row.cost ?? null,
		costUsd: Number(row.costUsd ?? 0),
		billingStatus: row.billingStatus,
		billingKey: row.billingKey,
		billingMessageId: row.billingMessageId,
		providerRequestId: row.providerRequestId,
		createdAt: epochMs(row.createdAt) ?? Date.now(),
	};
}

export function toRunDto(row: DBModelFailoverRun, attempts: DBModelFailoverAttempt[] = []): ModelFailoverRun {
	return {
		id: row.id,
		projectId: row.projectId,
		chatId: row.chatId,
		messageId: row.messageId,
		userId: row.userId,
		source: row.source,
		requested: {
			provider: row.requestedProvider,
			modelId: row.requestedModelId,
			...(row.requestedConfigId ? { llmConfigId: row.requestedConfigId } : {}),
		},
		selected:
			row.selectedProvider && row.selectedModelId
				? {
						provider: row.selectedProvider,
						modelId: row.selectedModelId,
						...(row.selectedConfigId ? { llmConfigId: row.selectedConfigId } : {}),
				  }
				: null,
		status: row.status,
		timeoutMs: row.timeoutMs,
		maxConcurrency: row.maxConcurrency,
		fallbackChain: row.fallbackChain ?? [],
		errorMessage: row.errorMessage,
		startedAt: epochMs(row.startedAt),
		finishedAt: epochMs(row.finishedAt),
		createdAt: epochMs(row.createdAt) ?? Date.now(),
		attempts: attempts.map(toAttemptDto),
	};
}
