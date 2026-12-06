import type { LlmSelectedModel } from '@nao/shared/types';

import type { TokenCost, TokenUsage } from './chat';

export const MODEL_FAILOVER_RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type ModelFailoverRunStatus = (typeof MODEL_FAILOVER_RUN_STATUSES)[number];

export const MODEL_FAILOVER_ATTEMPT_STATUSES = [
	'queued',
	'waiting',
	'running',
	'succeeded',
	'timed_out',
	'failed',
	'cancelled',
] as const;
export type ModelFailoverAttemptStatus = (typeof MODEL_FAILOVER_ATTEMPT_STATUSES)[number];

export const MODEL_FAILOVER_BILLING_STATUSES = ['not_billed', 'billable', 'billed', 'skipped'] as const;
export type ModelFailoverBillingStatus = (typeof MODEL_FAILOVER_BILLING_STATUSES)[number];

export type ModelFailoverRole = 'primary' | 'fallback';

export interface ModelFailoverTarget extends LlmSelectedModel {
	role: ModelFailoverRole;
}

export interface ModelFailoverSettings {
	enabled: boolean;
	fallback: LlmSelectedModel | null;
	timeoutMs: number;
	maxConcurrency: number;
	queueTimeoutMs?: number;
}

export interface ModelFailoverAttempt {
	id: string;
	runId: string;
	sequence: number;
	role: ModelFailoverRole;
	channelKey: string;
	provider: LlmSelectedModel['provider'];
	modelId: string;
	llmConfigId?: string;
	status: ModelFailoverAttemptStatus;
	queuePosition: number | null;
	concurrencyLimit: number;
	startedAt: number | null;
	finishedAt: number | null;
	waitMs: number | null;
	durationMs: number | null;
	timeoutMs: number;
	errorCode: string | null;
	errorMessage: string | null;
	usage: TokenUsage | null;
	cost: TokenCost | null;
	costUsd: number;
	billingStatus: ModelFailoverBillingStatus;
	billingKey: string | null;
	billingMessageId: string | null;
	providerRequestId: string | null;
	createdAt: number;
}

export interface ModelFailoverRun {
	id: string;
	projectId: string;
	chatId: string | null;
	messageId: string | null;
	userId: string | null;
	source: string;
	requested: LlmSelectedModel;
	selected: LlmSelectedModel | null;
	status: ModelFailoverRunStatus;
	timeoutMs: number;
	maxConcurrency: number;
	fallbackChain: LlmSelectedModel[];
	errorMessage: string | null;
	startedAt: number | null;
	finishedAt: number | null;
	createdAt: number;
	attempts: ModelFailoverAttempt[];
}

export interface ModelFailoverRunSummary {
	runs: ModelFailoverRun[];
	attemptCounts: {
		total: number;
		succeeded: number;
		timedOut: number;
		failed: number;
		cancelled: number;
		waiting: number;
		running: number;
	};
	billedCostUsd: number;
}

export class ModelFailoverCancelledError extends Error {
	constructor(message = 'Model failover was cancelled') {
		super(message);
		this.name = 'ModelFailoverCancelledError';
	}
}

export class ModelFailoverTimeoutError extends Error {
	constructor(public readonly target: LlmSelectedModel, public readonly timeoutMs: number) {
		super(`Model ${target.modelId} timed out after ${timeoutMs}ms`);
		this.name = 'ModelFailoverTimeoutError';
	}
}

export function modelFailoverChannelKey(model: LlmSelectedModel): string {
	return model.llmConfigId ? `${model.provider}:${model.llmConfigId}` : model.provider;
}

export function normalizeModelFailoverSettings(
	settings: Partial<ModelFailoverSettings> | null | undefined,
	env: Record<string, string | undefined> = process.env,
): ModelFailoverSettings {
	const envEnabled = env.NAO_MODEL_FAILOVER_ENABLED?.toLowerCase() === 'true';
	const timeoutMs = clampPositiveInteger(
		settings?.timeoutMs ?? env.NAO_MODEL_FAILOVER_TIMEOUT_MS,
		250,
		120_000,
		20_000,
	);
	const maxConcurrency = clampPositiveInteger(
		settings?.maxConcurrency ?? env.NAO_MODEL_FAILOVER_MAX_CONCURRENCY,
		1,
		16,
		2,
	);
	const queueTimeoutMs = parseOptionalPositiveInteger(
		settings?.queueTimeoutMs ?? env.NAO_MODEL_FAILOVER_QUEUE_TIMEOUT_MS,
	);
	const envFallback =
		env.NAO_MODEL_FAILOVER_FALLBACK_PROVIDER && env.NAO_MODEL_FAILOVER_FALLBACK_MODEL_ID
			? {
					provider: env.NAO_MODEL_FAILOVER_FALLBACK_PROVIDER as LlmSelectedModel['provider'],
					modelId: env.NAO_MODEL_FAILOVER_FALLBACK_MODEL_ID,
					...(env.NAO_MODEL_FAILOVER_FALLBACK_LLM_CONFIG_ID && {
						llmConfigId: env.NAO_MODEL_FAILOVER_FALLBACK_LLM_CONFIG_ID,
					}),
			  }
			: null;

	return {
		enabled: settings?.enabled ?? envEnabled,
		fallback: settings?.fallback ?? envFallback,
		timeoutMs,
		maxConcurrency,
		...(queueTimeoutMs ? { queueTimeoutMs } : {}),
	};
}

function parsePositiveInteger(value: unknown, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function clampPositiveInteger(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = parsePositiveInteger(value, fallback);
	return Math.min(max, Math.max(min, parsed));
}

function parseOptionalPositiveInteger(value: unknown): number | undefined {
	if (value === undefined || value === null || value === '') {
		return undefined;
	}
	return parsePositiveInteger(value, 0) || undefined;
}
