import type { AutomationRunNotificationPayload } from '@nao/shared/types';

import type { DBAutomationRunStep } from '../db/abstractSchema';
import * as automationQueries from '../queries/automation.queries';
import * as automationRunStepQueries from '../queries/automation-run-step.queries';
import * as notificationQueries from '../queries/notification.queries';
import type { AutomationIntegrationResult } from '../types/automation';
import { logger } from '../utils/logger';

export class AutomationRunCancelledError extends Error {
	constructor() {
		super('Automation run was cancelled.');
		this.name = 'AutomationRunCancelledError';
	}
}

export type AutomationRunLedgerOptions = {
	runId: string;
	automationId: string;
	projectId: string;
	ownerUserId: string;
	automationTitle: string;
};

type ToolCallOptionsLike = {
	toolCallId?: string;
};

type Recordable = Record<string, unknown>;

type DeliveryExecution<T> = {
	output: T;
	ok?: boolean;
	externalType?: string | null;
	externalId?: string | null;
	destination?: string | null;
	url?: string | null;
	error?: string | null;
};

export type RecordDeliveryInput<T> = {
	stepKey: string;
	parentToolCallId?: string;
	toolName: string;
	channel: AutomationIntegrationResult['type'];
	destination?: string | null;
	request?: unknown;
	revocable?: boolean;
	notify?: boolean;
	execute: () => Promise<DeliveryExecution<T>>;
};

export class AutomationRunLedger {
	constructor(private readonly options: AutomationRunLedgerOptions) {}

	instrumentTools<T extends Record<string, unknown>>(tools: T): T {
		return Object.fromEntries(
			Object.entries(tools).map(([name, tool]) => {
				const executable = tool as {
					execute?: (input: unknown, options: ToolCallOptionsLike) => Promise<unknown>;
				};
				if (!executable || typeof executable.execute !== 'function') {
					return [name, tool];
				}
				const originalExecute = executable.execute.bind(executable);
				return [
					name,
					{
						...(tool as Recordable),
						execute: (input: unknown, options: ToolCallOptionsLike) =>
							this.recordToolCall({
								name,
								toolCallId: options?.toolCallId,
								input,
								execute: () => originalExecute(input, options),
							}),
					},
				];
			}),
		) as T;
	}

	async recordToolCall<T>(input: {
		name: string;
		toolCallId?: string;
		input: unknown;
		execute: () => Promise<T>;
	}): Promise<T> {
		const toolCallId = input.toolCallId ?? crypto.randomUUID();
		const stepKey = `tool:${toolCallId}`;
		const sequence = await automationRunStepQueries.nextAutomationRunStepSequence(this.options.runId);
		const step = await automationRunStepQueries.createAutomationRunStep({
			runId: this.options.runId,
			automationId: this.options.automationId,
			stepKey,
			sequence,
			kind: 'tool',
			toolName: input.name,
			status: 'running',
			inputJson: toJsonValue(input.input),
			revocable: isRevocableToolStep(input.name, input.input),
		});

		try {
			await this.assertActive();
			const output = await input.execute();
			const external = extractToolExternal(input.name, output);
			const failed = isFailureOutput(output);
			await automationRunStepQueries.completeAutomationRunStep(step.id, {
				status: failed ? 'failed' : 'succeeded',
				outputJson: toJsonValue(output),
				...external,
				errorMessage: failed ? extractErrorMessage(output) : null,
			});
			if (isAutomationIntegrationTool(input.name)) {
				await appendIntegrationResultFromTool(this.options.runId, input.name, output);
			}
			return output;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (await this.isCancelled()) {
				await automationRunStepQueries.markAutomationRunStepCancelled(step.id, message);
			} else {
				await automationRunStepQueries.completeAutomationRunStep(step.id, {
					status: 'failed',
					errorMessage: message,
				});
			}
			throw error;
		}
	}

	async recordDelivery<T>(input: RecordDeliveryInput<T>): Promise<T> {
		const sequence = await automationRunStepQueries.nextAutomationRunStepSequence(this.options.runId);
		const parentStep = input.parentToolCallId
			? await automationRunStepQueries.getAutomationRunStepByKey(
					this.options.runId,
					`tool:${input.parentToolCallId}`,
				)
			: null;
		const step = await automationRunStepQueries.createAutomationRunStep({
			runId: this.options.runId,
			automationId: this.options.automationId,
			parentStepId: parentStep?.id ?? null,
			stepKey: input.stepKey,
			sequence,
			kind: 'delivery',
			toolName: input.toolName,
			status: 'running',
			inputJson: toJsonValue(input.request ?? { destination: input.destination }),
			destination: input.destination ?? null,
			revocable: input.revocable ?? false,
		});

		try {
			await this.assertActive();
			const delivery = await input.execute();
			const succeeded = delivery.ok !== false;
			await automationRunStepQueries.completeAutomationRunStep(step.id, {
				status: succeeded ? 'succeeded' : 'failed',
				outputJson: toJsonValue(delivery.output),
				externalType: delivery.externalType ?? input.channel,
				externalId: delivery.externalId ?? null,
				destination: delivery.destination ?? input.destination ?? null,
				errorMessage: delivery.error ?? null,
			});
			await this.recordDeliveryNotification(step.id, input, succeeded, delivery.error ?? null);
			await automationQueries.appendAutomationRunIntegrationResults(this.options.runId, [
				{
					type: input.channel,
					label: input.toolName,
					ok: succeeded,
					message: delivery.error ?? undefined,
					destination: delivery.destination ?? input.destination ?? undefined,
					url: delivery.url ?? undefined,
				},
			]);
			return delivery.output;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (await this.isCancelled()) {
				await automationRunStepQueries.markAutomationRunStepCancelled(step.id, message);
			} else {
				await automationRunStepQueries.completeAutomationRunStep(step.id, {
					status: 'failed',
					errorMessage: message,
				});
				await this.recordDeliveryNotification(step.id, input, false, message);
			}
			throw error;
		}
	}

	async assertActive(): Promise<void> {
		if (await this.isCancelled()) {
			throw new AutomationRunCancelledError();
		}
	}

	private async isCancelled(): Promise<boolean> {
		const run = await automationQueries.getAutomationRunById(this.options.runId);
		return run?.status === 'cancelled';
	}

	private async recordDeliveryNotification<T>(
		stepId: string,
		input: RecordDeliveryInput<T>,
		succeeded: boolean,
		errorMessage: string | null,
	): Promise<void> {
		if (input.notify === false) {
			return;
		}
		const channelLabel = deliveryChannelLabel(input.channel);
		const title = succeeded
			? `${this.options.automationTitle}: ${channelLabel} delivered`
			: `${this.options.automationTitle}: ${channelLabel} delivery failed`;
		const body = succeeded
			? input.destination
				? `Delivered to ${input.destination}.`
				: 'The external delivery completed.'
			: errorMessage || 'The external delivery failed.';
		const payload: AutomationRunNotificationPayload = {
			kind: 'automation_run',
			automationId: this.options.automationId,
			automationTitle: this.options.automationTitle,
			runId: this.options.runId,
			stepId,
			channel: input.channel,
			destination: input.destination ?? null,
			status: succeeded ? 'succeeded' : 'failed',
		};
		try {
			const notification = await notificationQueries.createNotification({
				userId: this.options.ownerUserId,
				projectId: this.options.projectId,
				category: 'automation_run',
				title,
				body,
				linkUrl: `/automation-runs/${this.options.runId}`,
				payload,
			});
			await automationRunStepQueries.setAutomationRunStepNotification(stepId, notification.id);
		} catch (error) {
			logger.error(`Failed to record automation delivery notification: ${String(error)}`, {
				source: 'system',
				projectId: this.options.projectId,
				context: { runId: this.options.runId, stepId },
			});
		}
	}
}

export function createAutomationRunLedger(options: AutomationRunLedgerOptions): AutomationRunLedger {
	return new AutomationRunLedger(options);
}

function deliveryChannelLabel(channel: AutomationIntegrationResult['type']): string {
	switch (channel) {
		case 'email':
			return 'Email';
		case 'slack':
			return 'Slack';
		case 'github':
			return 'GitHub';
	}
}

function isAutomationIntegrationTool(name: string): boolean {
	return name === 'send_automation_email' || name === 'send_automation_slack_message' || name.startsWith('github_');
}

function isRevocableToolStep(name: string, input: unknown): boolean {
	return name === 'story' && asRecord(input).action === 'create';
}

async function appendIntegrationResultFromTool(runId: string, name: string, output: unknown): Promise<void> {
	const record = asRecord(output);
	if (name === 'send_automation_email') {
		const recipients = Array.isArray(record.recipients) ? record.recipients.map(String) : [];
		await automationQueries.appendAutomationRunIntegrationResults(
			runId,
			recipients.map((recipient) => ({
				type: 'email' as const,
				label: name,
				ok: record.ok !== false,
				destination: recipient,
			})),
		);
		return;
	}
	if (name === 'send_automation_slack_message' && Array.isArray(record.deliveries)) {
		const results: AutomationIntegrationResult[] = record.deliveries.map((delivery) => {
			const item = asRecord(delivery);
			return {
				type: 'slack' as const,
				label: name,
				ok: item.ok === true,
				message: typeof item.error === 'string' ? item.error : undefined,
				destination: typeof item.channel === 'string' ? item.channel : undefined,
			};
		});
		await automationQueries.appendAutomationRunIntegrationResults(runId, results);
		return;
	}
	if (name.startsWith('github_') && record.repo) {
		await automationQueries.appendAutomationRunIntegrationResults(runId, [
			{
				type: 'github',
				label: name,
				ok: record.ok !== false,
				url: typeof record.url === 'string' ? record.url : undefined,
				destination: `${String(record.repo)}${record.number ? `#${String(record.number)}` : ''}`,
				message: extractErrorMessage(output) ?? undefined,
			},
		]);
	}
}

function extractToolExternal(
	name: string,
	output: unknown,
): Pick<DBAutomationRunStep, 'externalType' | 'externalId' | 'destination'> {
	const record = asRecord(output);
	if (name === 'story' && typeof record.story_id === 'string') {
		return {
			externalType: 'story',
			externalId: record.story_id,
			destination:
				typeof record.title === 'string' ? record.title : ((record.slug as string | undefined) ?? null),
		};
	}
	if (name === 'send_automation_slack_message' && typeof record.threadId === 'string') {
		const delivery = Array.isArray(record.deliveries) ? asRecord(record.deliveries[0]) : null;
		return {
			externalType: 'slack_thread',
			externalId: record.threadId,
			destination: delivery && typeof delivery.channel === 'string' ? delivery.channel : null,
		};
	}
	if (name.startsWith('github_') && typeof record.url === 'string') {
		const externalType =
			name === 'github_create_issue'
				? 'github_issue'
				: name === 'github_create_pull_request'
					? 'github_pull_request'
					: name === 'github_add_comment'
						? 'github_comment'
						: 'tool';
		return {
			externalType,
			externalId: record.url,
			destination: typeof record.repo === 'string' ? record.repo : null,
		};
	}
	return { externalType: null, externalId: null, destination: null };
}

function isFailureOutput(output: unknown): boolean {
	const record = asRecord(output);
	return record.ok === false || (typeof record.error === 'string' && record.ok === undefined && !record.deliveries);
}

function extractErrorMessage(output: unknown): string | null {
	const record = asRecord(output);
	if (typeof record.error === 'string') {
		return record.error;
	}
	if (typeof record.message === 'string') {
		return record.message;
	}
	return null;
}

function asRecord(value: unknown): Recordable {
	return value && typeof value === 'object' ? (value as Recordable) : {};
}

function toJsonValue(value: unknown): unknown {
	if (value === undefined) {
		return null;
	}
	try {
		return JSON.parse(
			JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? Number(item) : item)),
		) as unknown;
	} catch {
		return String(value);
	}
}
