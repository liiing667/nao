import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getAutomationById: vi.fn(),
	getAutomationRunById: vi.fn(),
	createAutomationRun: vi.fn(),
	attachRunChat: vi.fn(),
	completeAutomationRun: vi.fn(),
	failAutomationRun: vi.fn(),
	createChat: vi.fn(),
	getChat: vi.fn(),
	getChatMessages: vi.fn(),
	upsertMessage: vi.fn(),
	getUser: vi.fn(),
	getGithubToken: vi.fn(),
	createAgent: vi.fn(),
	listAutomationRunSteps: vi.fn(),
	cancelAutomationRunSteps: vi.fn(),
	markInterruptedAutomationRunSteps: vi.fn(),
	createLedger: vi.fn(),
}));

vi.mock('../../src/queries/automation.queries', () => ({
	getAutomationById: mocks.getAutomationById,
	getAutomationRunById: mocks.getAutomationRunById,
	createAutomationRun: mocks.createAutomationRun,
	attachRunChat: mocks.attachRunChat,
	completeAutomationRun: mocks.completeAutomationRun,
	failAutomationRun: mocks.failAutomationRun,
	setRunLlmConfig: vi.fn(),
}));
vi.mock('../../src/queries/automation-run-step.queries', () => ({
	listAutomationRunSteps: mocks.listAutomationRunSteps,
	cancelAutomationRunSteps: mocks.cancelAutomationRunSteps,
	markInterruptedAutomationRunSteps: mocks.markInterruptedAutomationRunSteps,
}));
vi.mock('../../src/services/automation-run-ledger.service', () => ({
	createAutomationRunLedger: mocks.createLedger,
	AutomationRunCancelledError: class AutomationRunCancelledError extends Error {},
}));
vi.mock('../../src/agents/profiles/automation', () => ({
	automationAgent: vi.fn(() => ({})),
}));
vi.mock('../../src/queries/chat.queries', () => ({
	createChat: mocks.createChat,
	getChat: mocks.getChat,
	getChatMessages: mocks.getChatMessages,
	upsertMessage: mocks.upsertMessage,
}));
vi.mock('../../src/queries/user.queries', () => ({
	getUser: mocks.getUser,
	getGithubToken: mocks.getGithubToken,
}));
vi.mock('../../src/services/agent', () => ({
	agentService: { create: mocks.createAgent },
}));
vi.mock('../../src/services/mcp', () => ({
	mcpService: { initializeMcpState: vi.fn() },
}));
vi.mock('../../src/services/skill', () => ({
	skillService: { initializeSkills: vi.fn() },
}));
vi.mock('../../src/services/automation-tools', () => ({
	AUTOMATION_INTEGRATION_TOOL_NAMES: ['send_automation_email', 'send_automation_slack_message'],
	createAutomationTools: vi.fn(() => ({})),
	getAutomationIntegrationToolNames: vi.fn(() => ['send_automation_slack_message']),
	isGithubAutomationTool: vi.fn(() => false),
}));
vi.mock('../../src/agents/tools', () => ({
	getTools: vi.fn(() => ({})),
}));
vi.mock('../../src/components/ai/automation-run-prompt', () => ({
	renderAutomationRunPrompt: vi.fn(() => 'run automation'),
	renderAutomationRunRecoveryPrompt: vi.fn(() => 'recovery checkpoint'),
}));
vi.mock('../../src/utils/logger', () => ({
	logger: { info: vi.fn(), error: vi.fn() },
}));

import { interruptRunningAutomations, resumeAutomationRun, runAutomation } from '../../src/handlers/automation.handler';

describe('automation run integration results', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAutomationRunById.mockResolvedValue({ id: 'run-1', status: 'running' });
		mocks.createLedger.mockReturnValue({ instrumentTools: (tools: unknown) => tools });
		mocks.getAutomationById.mockResolvedValue({
			id: 'automation-1',
			projectId: 'project-1',
			userId: 'user-1',
			title: 'Orders',
			prompt: 'Send orders',
			integrations: { slack: { enabled: true, channelId: 'C0123456789, #sales, sales team' } },
			mcpEnabled: false,
			modelProvider: null,
			modelId: null,
			timezone: null,
			enabled: true,
		});
		mocks.createAutomationRun.mockResolvedValue({ id: 'run-1', automationId: 'automation-1', status: 'running' });
		mocks.getUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });
		mocks.createChat.mockResolvedValue([{ id: 'chat-1' }]);
		mocks.getChat.mockResolvedValue([{ id: 'chat-1', messages: [] }]);
		mocks.getGithubToken.mockResolvedValue(null);
		mocks.createAgent.mockResolvedValue({
			stream: createEmptyStream,
			getModelSelection: () => ({ provider: 'openai', modelId: 'gpt-5-mini', llmConfigId: 'config-1' }),
		});
	});

	it('records one Slack result per channel', async () => {
		mocks.getChatMessages.mockResolvedValue([
			{
				id: 'message-1',
				role: 'assistant',
				parts: [
					slackToolPart('call-1', {
						ok: true,
						threadId: 'slack:C0123456789:111.222',
						attachments: [],
						deliveries: [
							{ channel: 'C0123456789', ok: true, threadId: 'slack:C0123456789:111.222' },
							{ channel: '#sales', ok: false, error: 'not_in_channel' },
							{ channel: 'sales team', ok: false, error: 'Channel names cannot contain spaces.' },
						],
					}),
				],
			},
		]);

		await runAutomation('automation-1', { trigger: 'manual' });

		expect(mocks.completeAutomationRun).toHaveBeenCalledWith('run-1', [
			{
				type: 'slack',
				label: 'send_automation_slack_message',
				ok: true,
				message: undefined,
				destination: 'C0123456789',
			},
			{
				type: 'slack',
				label: 'send_automation_slack_message',
				ok: false,
				message: 'not_in_channel',
				destination: '#sales',
			},
			{
				type: 'slack',
				label: 'send_automation_slack_message',
				ok: false,
				message: 'Channel names cannot contain spaces.',
				destination: 'sales team',
			},
		]);
	});

	it('resumes the original chat and checkpoint instead of creating another run chat', async () => {
		mocks.createAutomationRun.mockResolvedValue({
			id: 'run-1',
			automationId: 'automation-1',
			status: 'failed',
			chatId: 'chat-existing',
			retryCount: 1,
		});
		mocks.listAutomationRunSteps.mockResolvedValue([
			{
				id: 'step-story',
				stepKey: 'tool:story-call',
				kind: 'story',
				toolName: 'story',
				status: 'succeeded',
				externalType: 'story',
				externalId: 'story-1',
				destination: 'Orders story',
			},
		]);
		mocks.getChat.mockResolvedValue([{ id: 'chat-existing', messages: [] }]);
		mocks.getChatMessages.mockResolvedValue([
			{
				id: 'message-1',
				role: 'assistant',
				parts: [
					slackToolPart('call-1', {
						ok: true,
						threadId: 'slack:C0123456789:111.222',
						deliveries: [{ channel: 'C0123456789', ok: true, threadId: 'slack:C0123456789:111.222' }],
					}),
				],
			},
		]);

		await resumeAutomationRun({
			id: 'run-1',
			automationId: 'automation-1',
			status: 'failed',
			chatId: 'chat-existing',
			retryCount: 1,
		} as never);

		expect(mocks.createChat).not.toHaveBeenCalled();
		expect(mocks.attachRunChat).not.toHaveBeenCalled();
		expect(mocks.listAutomationRunSteps).toHaveBeenCalledWith('run-1');
		expect(mocks.upsertMessage).toHaveBeenCalledWith(
			expect.objectContaining({ chatId: 'chat-existing', role: 'user', source: 'automation' }),
			{ updateMetadata: false },
		);
		expect(mocks.completeAutomationRun).toHaveBeenCalledWith(
			'run-1',
			expect.arrayContaining([expect.objectContaining({ type: 'slack', destination: 'C0123456789', ok: true })]),
		);
	});

	it.each([
		['a plain error', 'Your credit balance is too low.'],
		['a JSON error', JSON.stringify({ error: { message: 'Your credit balance is too low.' } })],
	])('fails the run with the model error when the model streams %s', async (_label, errorText) => {
		mocks.createAgent.mockResolvedValue({
			stream: () => createErrorStream(errorText),
			getModelSelection: () => ({ provider: 'anthropic', modelId: 'claude-opus-4-8' }),
		});
		mocks.getChatMessages.mockResolvedValue([]);

		await expect(runAutomation('automation-1', { trigger: 'schedule' })).rejects.toThrow();

		expect(mocks.failAutomationRun).toHaveBeenCalledWith('run-1', 'Model error: Your credit balance is too low.');
	});
});

describe('interrupting automation runs on shutdown', () => {
	const interruptedMessage = 'The automation run was interrupted because the server running it stopped.';

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAutomationById.mockResolvedValue({ id: 'automation-1', projectId: 'project-1', userId: 'user-1' });
		mocks.createAutomationRun.mockResolvedValue({ id: 'run-1', automationId: 'automation-1', status: 'running' });
		mocks.getUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });
		mocks.createChat.mockResolvedValue([{ id: 'chat-1' }]);
		mocks.getChat.mockResolvedValue([{ id: 'chat-1', messages: [] }]);
		mocks.getChatMessages.mockResolvedValue([]);
	});

	it('fails the running run before stopping its agent', async () => {
		const agent = createStoppableAgent();
		mocks.createAgent.mockResolvedValue(agent);

		const run = runAutomation('automation-1', { trigger: 'manual' }).catch((error: Error) => error);
		await vi.waitFor(() => expect(agent.stream).toHaveBeenCalled());
		await interruptRunningAutomations();

		expect(mocks.failAutomationRun).toHaveBeenNthCalledWith(1, 'run-1', interruptedMessage);
		expect(agent.isStopped).toBe(true);
		expect(await run).toBeInstanceOf(Error);
	});

	it('never starts the agent of a run interrupted during its setup', async () => {
		const agent = createStoppableAgent();
		let finishSetup = () => {};
		mocks.createAgent.mockReturnValue(
			new Promise((resolve) => {
				finishSetup = () => resolve(agent);
			}),
		);

		const run = runAutomation('automation-1', { trigger: 'manual' }).catch((error: Error) => error);
		await vi.waitFor(() => expect(mocks.createAgent).toHaveBeenCalled());
		await interruptRunningAutomations();
		finishSetup();

		expect(await run).toBeInstanceOf(Error);
		expect(agent.stream).not.toHaveBeenCalled();
		expect(mocks.failAutomationRun).toHaveBeenNthCalledWith(1, 'run-1', interruptedMessage);
	});
});

function createStoppableAgent() {
	let closeStream = () => {};
	const agent = {
		isStopped: false,
		stream: vi.fn(
			() =>
				new ReadableStream({
					start(controller) {
						closeStream = () => controller.close();
					},
				}),
		),
		stop: () => {
			agent.isStopped = true;
			closeStream();
		},
		waitUntilFinished: () => Promise.resolve(),
		getModelSelection: () => ({ provider: 'openai', modelId: 'gpt-5-mini' }),
	};
	return agent;
}

function createEmptyStream() {
	return new ReadableStream({
		start(controller) {
			controller.close();
		},
	});
}

function createErrorStream(errorText: string) {
	return new ReadableStream({
		start(controller) {
			controller.enqueue({ type: 'start', messageId: 'message-1' });
			controller.enqueue({ type: 'error', errorText });
			controller.close();
		},
	});
}

function slackToolPart(toolCallId: string, output: unknown) {
	return {
		type: 'tool-send_automation_slack_message',
		toolCallId,
		state: 'output-available',
		input: { text: 'Weekly report' },
		output,
	};
}
