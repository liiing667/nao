import type {
	LanguageModelV3,
	LanguageModelV3CallOptions,
	LanguageModelV3GenerateResult,
	LanguageModelV3StreamPart,
	LanguageModelV3StreamResult,
	LanguageModelV3Usage,
} from '@ai-sdk/provider';
import { isSameModel, type LlmSelectedModel } from '@nao/shared/types';

import { modelFailoverService, type ModelFailoverService } from '../services/model-failover.service';
import type { TokenCost, TokenUsage } from '../types/chat';
import type { ModelFailoverRun, ModelFailoverSettings, ModelFailoverTarget } from '../types/model-failover';
import { convertToCost } from '../utils/ai';
import { assertBudgetNotExceeded } from '../utils/budget';
import { getProjectDeclaredModels } from '../utils/llm';
import { logger } from '../utils/logger';

export interface FailoverModelTarget {
	selection: LlmSelectedModel;
	model: LanguageModelV3;
}

export interface ModelFailoverCoordinatorOptions {
	projectId: string;
	userId?: string;
	chatId?: string;
	source?: string;
	primary: FailoverModelTarget;
	fallbacks: FailoverModelTarget[];
	settings: ModelFailoverSettings;
	service?: ModelFailoverService;
	onUpdate?: (run: ModelFailoverRun) => void | Promise<void>;
}

export class ModelFailoverCoordinator {
	private messageId: string | undefined;
	private winner: { selection: LlmSelectedModel; attemptId: string } | undefined;
	private readonly service: ModelFailoverService;

	constructor(private readonly options: ModelFailoverCoordinatorOptions) {
		this.service = options.service ?? modelFailoverService;
	}

	setOnUpdate(onUpdate: ModelFailoverCoordinatorOptions['onUpdate']): void {
		this.options.onUpdate = onUpdate;
	}

	setMessageId(messageId: string): void {
		this.messageId = messageId;
	}

	getActualSelection(): LlmSelectedModel {
		return this.winner?.selection ?? this.options.primary.selection;
	}

	getWinningAttemptId(): string | undefined {
		return this.winner?.attemptId;
	}

	createLanguageModel(): LanguageModelV3 {
		return new FailoverLanguageModel(this);
	}

	async settleTurnBilling(input: { messageId: string; usage: TokenUsage; cost: TokenCost }): Promise<void> {
		if (!this.winner) {
			return;
		}
		await this.service.settleBilling({
			attemptId: this.winner.attemptId,
			messageId: input.messageId,
			usage: input.usage,
			cost: input.cost,
			billingKey: `chat-message:${input.messageId}`,
		});
	}

	async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
		const targets = this.targets();
		const chain = await this.service.runChain<LanguageModelV3StreamResult>({
			projectId: this.options.projectId,
			userId: this.options.userId,
			chatId: this.options.chatId,
			messageId: this.messageId,
			source: this.options.source ?? 'chat',
			requested: toFailoverTarget(this.options.primary.selection, 'primary'),
			targets,
			settings: this.options.settings,
			signal: options.abortSignal,
			onUpdate: this.options.onUpdate,
			beforeAttempt: async (target) => {
				if (target.role === 'fallback') {
					await assertBudgetNotExceeded(this.options.projectId, target.provider, this.options.userId);
				}
			},
			execute: async (target, context) => {
				const model = this.modelFor(target);
				const result = await model.doStream({ ...options, abortSignal: context.signal });
				let latestUsage: TokenUsage | undefined;
				let releaseStreamResources: (() => Promise<void>) | undefined;
				const trackedStream = trackModelStream(result.stream, {
					onUsage: (usage) => {
						latestUsage = usage;
						void resolveFailoverCost(this.options.projectId, toSelection(target), usage)
							.then((cost) => context.recordUsage(usage, cost))
							.catch((error) =>
								logger.warn('Failed to record streaming failover usage', {
									source: 'agent',
									context: { attemptId: context.attemptId, error: String(error) },
								}),
							);
					},
					onMetadata: (requestId) => {
						void context.recordProviderRequestId(requestId).catch((error) =>
							logger.warn('Failed to record provider request id', {
								source: 'agent',
								context: { attemptId: context.attemptId, error: String(error) },
							}),
						);
					},
					onSettled: (streamError) => {
						void releaseStreamResources?.();
						if (context.signal.aborted || streamError) {
							void this.service
								.markStreamAttemptTerminal(context.attemptId, {
									aborted: context.signal.aborted,
									error: streamError,
								})
								.catch(() => undefined);
						}
					},
				});
				return {
					value: { ...result, stream: trackedStream },
					usage: latestUsage ?? null,
					cost: null,
					cleanup: () => undefined,
					registerRelease: (release) => {
						releaseStreamResources = release;
					},
				} as AttemptStreamOutput;
			},
		});

		if (!chain.success) {
			throw createChainError(chain.run.errorMessage, chain.error);
		}

		this.noteWinner(chain.success.target, chain.success.attempt.id);
		const output = chain.success.output as AttemptStreamOutput;
		output.registerRelease?.(chain.success.releaseResources);
		return output.value;
	}

	async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
		const targets = this.targets();
		const chain = await this.service.runChain<LanguageModelV3GenerateResult>({
			projectId: this.options.projectId,
			userId: this.options.userId,
			chatId: this.options.chatId,
			messageId: this.messageId,
			source: this.options.source ?? 'chat',
			requested: toFailoverTarget(this.options.primary.selection, 'primary'),
			targets,
			settings: this.options.settings,
			signal: options.abortSignal,
			onUpdate: this.options.onUpdate,
			beforeAttempt: async (target) => {
				if (target.role === 'fallback') {
					await assertBudgetNotExceeded(this.options.projectId, target.provider, this.options.userId);
				}
			},
			execute: async (target, context) => {
				const model = this.modelFor(target);
				const result = await model.doGenerate({ ...options, abortSignal: context.signal });
				const usage = normalizeUsage(result.usage);
				return {
					value: result,
					usage,
					cost: await resolveFailoverCost(this.options.projectId, toSelection(target), usage),
						providerRequestId: result.response?.id ?? null,
				};
			},
		});

		if (!chain.success) {
			throw createChainError(chain.run.errorMessage, chain.error);
		}
		this.noteWinner(chain.success.target, chain.success.attempt.id);
		return chain.success.output.value;
	}

	private targets(): ModelFailoverTarget[] {
		return [
			toFailoverTarget(this.options.primary.selection, 'primary'),
			...this.options.fallbacks.map((target) => toFailoverTarget(target.selection, 'fallback')),
		];
	}

	private modelFor(target: ModelFailoverTarget): LanguageModelV3 {
		const match =
			target.role === 'primary'
				? this.options.primary
				: this.options.fallbacks.find((candidate) => isSameModel(candidate.selection, target));
		if (!match) {
			throw new Error(`No resolved model for failover target ${target.provider}/${target.modelId}`);
		}
		return match.model;
	}

	private noteWinner(target: ModelFailoverTarget, attemptId: string): void {
		this.winner = { selection: toSelection(target), attemptId };
	}
}

class FailoverLanguageModel implements LanguageModelV3 {
	readonly specificationVersion = 'v3' as const;

	constructor(private readonly coordinator: ModelFailoverCoordinator) {}

	get provider(): string {
		return this.coordinator.getActualSelection().provider;
	}

	get modelId(): string {
		return this.coordinator.getActualSelection().modelId;
	}

	doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
		return this.coordinator.doStream(options);
	}

	doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
		return this.coordinator.doGenerate(options);
	}
}

interface AttemptStreamOutput {
	value: LanguageModelV3StreamResult;
	registerRelease?: (release: () => Promise<void>) => void;
}

function toFailoverTarget(selection: LlmSelectedModel, role: ModelFailoverTarget['role']): ModelFailoverTarget {
	return { ...selection, role };
}

function toSelection(target: ModelFailoverTarget): LlmSelectedModel {
	const { role: _role, ...selection } = target;
	return selection;
}

function createChainError(message: string | null, cause: unknown): Error {
	const error = new Error(message ?? 'Model failover exhausted all configured targets');
	(error as Error & { cause?: unknown }).cause = cause;
	return error;
}

function trackModelStream(
	stream: ReadableStream<LanguageModelV3StreamPart>,
	handlers: {
		onUsage: (usage: TokenUsage) => void;
		onMetadata?: (requestId: string) => void;
		onSettled?: (error?: unknown) => void;
	},
): ReadableStream<LanguageModelV3StreamPart> {
	const reader = stream.getReader();
	let settled = false;
	const settle = (error?: unknown) => {
		if (settled) {
			return;
		}
		settled = true;
		handlers.onSettled?.(error);
	};

	return new ReadableStream<LanguageModelV3StreamPart>({
		async pull(controller) {
			try {
				const { done, value } = await reader.read();
				if (done) {
					settle();
					controller.close();
					return;
				}
				inspectStreamPart(value, handlers);
				controller.enqueue(value);
			} catch (error) {
				settle(error);
				controller.error(error);
			}
		},
		async cancel(reason) {
			try {
				await reader.cancel(reason);
			} finally {
				settle(reason);
			}
		},
	});
}

function inspectStreamPart(
	part: LanguageModelV3StreamPart,
	handlers: { onUsage: (usage: TokenUsage) => void; onMetadata?: (requestId: string) => void },
): void {
	if (part.type === 'response-metadata' && part.id) {
		handlers.onMetadata?.(part.id);
	}
	if (part.type === 'finish' && part.usage) {
		handlers.onUsage(normalizeUsage(part.usage));
	}
	if (part.type === 'usage' && 'usage' in part && part.usage) {
		handlers.onUsage(normalizeUsage(part.usage as LanguageModelV3Usage));
	}
}

function normalizeUsage(usage: LanguageModelV3Usage | undefined): TokenUsage {
	if (!usage) {
		return emptyUsage();
	}
	const input = usage.inputTokens;
	const output = usage.outputTokens;
	const inputTotal = typeof input === 'number' ? input : input?.total;
	const outputTotal = typeof output === 'number' ? output : output?.total;
	return {
		inputTotalTokens: inputTotal,
		inputNoCacheTokens:
			typeof input === 'object' && input
				? input.noCache ?? Math.max(0, (input.total ?? 0) - (input.cacheRead ?? 0) - (input.cacheWrite ?? 0))
				: undefined,
		inputCacheReadTokens: typeof input === 'object' && input ? input.cacheRead : undefined,
		inputCacheWriteTokens: typeof input === 'object' && input ? input.cacheWrite : undefined,
		outputTotalTokens: outputTotal,
		outputTextTokens: typeof output === 'object' && output ? output.text : undefined,
		outputReasoningTokens: typeof output === 'object' && output ? output.reasoning : undefined,
		totalTokens: usage.totalTokens ?? (inputTotal ?? 0) + (outputTotal ?? 0),
	};
}

function emptyUsage(): TokenUsage {
	return {
		inputTotalTokens: undefined,
		inputNoCacheTokens: undefined,
		inputCacheReadTokens: undefined,
		inputCacheWriteTokens: undefined,
		outputTotalTokens: undefined,
		outputTextTokens: undefined,
		outputReasoningTokens: undefined,
		totalTokens: undefined,
	};
}

export async function resolveFailoverCost(
	projectId: string,
	selection: LlmSelectedModel,
	usage: TokenUsage,
): Promise<TokenCost | undefined> {
	const sources = await getProjectDeclaredModels(projectId);
	const source = sources.find(
		(candidate) =>
			candidate.provider === selection.provider &&
			(!selection.llmConfigId || candidate.llmConfigId === selection.llmConfigId),
	);
	return convertToCost(usage, selection.provider, selection.modelId, source?.models ?? []);
}
