import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getAutomationRunById: vi.fn(),
	appendAutomationRunIntegrationResults: vi.fn(),
	createAutomationRunStep: vi.fn(),
	getAutomationRunStepByKey: vi.fn(),
	nextAutomationRunStepSequence: vi.fn(),
	completeAutomationRunStep: vi.fn(),
	markAutomationRunStepCancelled: vi.fn(),
	setAutomationRunStepNotification: vi.fn(),
	createNotification: vi.fn(),
	loggerError: vi.fn(),
}));

vi.mock('../../src/queries/automation.queries', () => ({
	getAutomationRunById: mocks.getAutomationRunById,
	appendAutomationRunIntegrationResults: mocks.appendAutomationRunIntegrationResults,
}));

vi.mock('../../src/queries/automation-run-step.queries', () => ({
	createAutomationRunStep: mocks.createAutomationRunStep,
	getAutomationRunStepByKey: mocks.getAutomationRunStepByKey,
	nextAutomationRunStepSequence: mocks.nextAutomationRunStepSequence,
	completeAutomationRunStep: mocks.completeAutomationRunStep,
	markAutomationRunStepCancelled: mocks.markAutomationRunStepCancelled,
	setAutomationRunStepNotification: mocks.setAutomationRunStepNotification,
}));

vi.mock('../../src/queries/notification.queries', () => ({
	createNotification: mocks.createNotification,
}));

vi.mock('../../src/utils/logger', () => ({
	logger: { error: mocks.loggerError, info: vi.fn(), warn: vi.fn() },
}));

import {
	AutomationRunCancelledError,
	createAutomationRunLedger,
} from '../../src/services/automation-run-ledger.service';

const ledgerOptions = {
	runId: 'run-1',
	automationId: 'automation-1',
	projectId: 'project-1',
	ownerUserId: 'user-1',
	automationTitle: 'Recovery digest',
};

describe('AutomationRunLedger', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAutomationRunById.mockResolvedValue({ id: 'run-1', status: 'running' });
		mocks.nextAutomationRunStepSequence.mockResolvedValue(1);
		mocks.createAutomationRunStep.mockResolvedValue({ id: 'step-1' });
		mocks.completeAutomationRunStep.mockResolvedValue(undefined);
		mocks.createNotification.mockResolvedValue({ id: 'notification-1' });
	});

	it('records a successful tool step with its external result and integration summary', async () => {
		const execute = vi.fn(async () => ({
			ok: true,
			repo: 'owner/repo',
			number: 42,
			url: 'https://github.com/owner/repo/issues/42',
		}));
		const ledger = createAutomationRunLedger(ledgerOptions);

		await expect(
			ledger.recordToolCall({
				name: 'github_create_issue',
				toolCallId: 'call-1',
				input: { title: 'Fix' },
				execute,
			}),
		).resolves.toMatchObject({ number: 42 });

		expect(execute).toHaveBeenCalledOnce();
		expect(mocks.createAutomationRunStep).toHaveBeenCalledWith(
			expect.objectContaining({
				stepKey: 'tool:call-1',
				kind: 'tool',
				toolName: 'github_create_issue',
				status: 'running',
			}),
		);
		expect(mocks.completeAutomationRunStep).toHaveBeenCalledWith(
			'step-1',
			expect.objectContaining({
				status: 'succeeded',
				externalType: 'github_issue',
				externalId: 'https://github.com/owner/repo/issues/42',
				destination: 'owner/repo',
			}),
		);
		expect(mocks.appendAutomationRunIntegrationResults).toHaveBeenCalledWith('run-1', [
			expect.objectContaining({ type: 'github', destination: 'owner/repo#42', ok: true }),
		]);
	});

	it('stops a tool step when the run has been cancelled', async () => {
		mocks.getAutomationRunById.mockResolvedValue({ id: 'run-1', status: 'cancelled' });
		mocks.createAutomationRunStep.mockResolvedValue({ id: 'step-cancel' });
		const execute = vi.fn();
		const ledger = createAutomationRunLedger(ledgerOptions);

		await expect(
			ledger.recordToolCall({ name: 'story', toolCallId: 'call-cancel', input: {}, execute }),
		).rejects.toBeInstanceOf(AutomationRunCancelledError);
		expect(execute).not.toHaveBeenCalled();
		expect(mocks.markAutomationRunStepCancelled).toHaveBeenCalledWith('step-cancel', expect.any(String));
	});

	it('records each delivery, links its notification record, and appends the delivery result', async () => {
		mocks.createAutomationRunStep.mockResolvedValue({ id: 'delivery-1' });
		mocks.getAutomationRunStepByKey.mockResolvedValue({ id: 'parent-tool-step' });
		const send = vi.fn(async () => ({ channel: 'C01', ok: true, threadId: '123.456' }));
		const ledger = createAutomationRunLedger(ledgerOptions);

		const output = await ledger.recordDelivery({
			stepKey: 'delivery:call-1:slack:C01',
			parentToolCallId: 'call-1',
			toolName: 'send_automation_slack_message',
			channel: 'slack',
			destination: 'C01',
			revocable: true,
			execute: async () => ({
				output: await send(),
				ok: true,
				externalType: 'slack_message',
				externalId: '123.456',
				destination: 'C01',
			}),
		});

		expect(output).toEqual({ channel: 'C01', ok: true, threadId: '123.456' });
		expect(send).toHaveBeenCalledOnce();
		expect(mocks.createAutomationRunStep).toHaveBeenCalledWith(
			expect.objectContaining({ parentStepId: 'parent-tool-step', kind: 'delivery', revocable: true }),
		);
		expect(mocks.createNotification).toHaveBeenCalledWith(
			expect.objectContaining({
				userId: 'user-1',
				projectId: 'project-1',
				category: 'automation_run',
				linkUrl: '/automation-runs/run-1',
				payload: expect.objectContaining({ kind: 'automation_run', runId: 'run-1', stepId: 'delivery-1' }),
			}),
		);
		expect(mocks.setAutomationRunStepNotification).toHaveBeenCalledWith('delivery-1', 'notification-1');
		expect(mocks.appendAutomationRunIntegrationResults).toHaveBeenCalledWith('run-1', [
			expect.objectContaining({ type: 'slack', destination: 'C01', ok: true }),
		]);
	});
});
