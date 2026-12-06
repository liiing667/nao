import { isSameModel, type LlmSelectedModel } from '@nao/shared/types';

import { ModelFailoverCoordinator } from '../agents/model-failover-model';
import type { ProviderModelResult } from '../agents/providers';
import type { ManagedAiUsageContext } from '../agents/managed-ai';
import type { AgentSettings } from '../types/agent-settings';
import { normalizeModelFailoverSettings } from '../types/model-failover';
import { resolveProviderModel } from './llm';
import { logger } from './logger';

export interface ResolveModelFailoverCoordinatorOptions {
	projectId: string;
	userId?: string;
	chatId: string;
	primarySelection: LlmSelectedModel;
	primaryConfig: ProviderModelResult;
	agentSettings: AgentSettings | null;
	usageContext: ManagedAiUsageContext;
}

export async function resolveModelFailoverCoordinator(
	options: ResolveModelFailoverCoordinatorOptions,
): Promise<ModelFailoverCoordinator | null> {
	const policy = normalizeModelFailoverSettings(options.agentSettings?.modelFailover);
	if (!policy.enabled || !policy.fallback || isSameModel(policy.fallback, options.primarySelection)) {
		return null;
	}

	const fallbackConfig = await resolveProviderModel(
		options.projectId,
		policy.fallback.provider,
		policy.fallback.modelId,
		true,
		options.usageContext,
		undefined,
		policy.fallback.llmConfigId,
	);
	if (!fallbackConfig) {
		logger.warn('Configured model failover target could not be resolved', {
			source: 'agent',
			context: {
				projectId: options.projectId,
				fallback: `${policy.fallback.provider}/${policy.fallback.modelId}`,
			},
		});
		return null;
	}

	return new ModelFailoverCoordinator({
		projectId: options.projectId,
		userId: options.userId,
		chatId: options.chatId,
		primary: {
			selection: options.primarySelection,
			model: options.primaryConfig.model,
		},
		fallbacks: [
			{
				selection: policy.fallback,
				model: fallbackConfig.model,
			},
		],
		settings: policy,
	});
}
