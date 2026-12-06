import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getProjectAutomationRun: vi.fn(),
	getAutomation: vi.fn(),
	getAutomationRunStep: vi.fn(),
	markAutomationRunStepRevoked: vi.fn(),
	setAutomationRunStepRevokeError: vi.fn(),
	getNotificationById: vi.fn(),
	updateNotificationPayload: vi.fn(),
	deleteNotificationById: vi.fn(),
	deleteStory: vi.fn(),
	deleteSlackMessage: vi.fn(),
}));

vi.mock('../../src/queries/automation.queries', () => ({
	getProjectAutomationRun: mocks.getProjectAutomationRun,
	getAutomation: mocks.getAutomation,
}));

vi.mock('../../src/queries/automation-run-step.queries', () => ({
	getAutomationRunStep: mocks.getAutomationRunStep,
	markAutomationRunStepRevoked: mocks.markAutomationRunStepRevoked,
	setAutomationRunStepRevokeError: mocks.setAutomationRunStepRevokeError,
}));

vi.mock('../../src/queries/notification.queries', () => ({
	getNotificationById: mocks.getNotificationById,
	updateNotificationPayload: mocks.updateNotificationPayload,
	deleteNotificationById: mocks.deleteNotificationById,
}));

vi.mock('../../src/queries/story.queries', () => ({
	deleteStory: mocks.deleteStory,
}));

vi.mock('../../src/services/slack', () => ({
	slackService: { deleteMessage: mocks.deleteSlackMessage },
}));

import { revokeAutomationRunStep } from '../../src/services/automation-run-recovery.service';

const projectId = 'project-1';
const userId = 'user-1';
const runId = 'run-1';
const stepId = 'step-1';

describe('revokeAutomationRunStep', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getProjectAutomationRun.mockResolvedValue({
			id: runId,
			automationId: 'automation-1',
			projectId,
		});
		mocks.getAutomation.mockResolvedValue({ id: 'automation-1', projectId, accessRole: 'editor' });
		mocks.getNotificationById.mockResolvedValue({ id: 'notification-1', payload: { kind: 'automation_run' } });
		mocks.markAutomationRunStepRevoked.mockResolvedValue(undefined);
		mocks.setAutomationRunStepRevokeError.mockResolvedValue(undefined);
	});

	it('deletes a created story and marks its linked notification revoked', async () => {
		const step = {
			id: stepId,
			runId,
			status: 'succeeded',
			externalType: 'story',
			externalId: 'story-1',
			destination: 'Recovery story',
			notificationId: 'notification-1',
		};
		mocks.getAutomationRunStep.mockResolvedValueOnce(step).mockResolvedValueOnce({ ...step, status: 'revoked' });

		const result = await revokeAutomationRunStep(projectId, userId, runId, stepId);

		expect(mocks.deleteStory).toHaveBeenCalledWith('story-1');
		expect(mocks.updateNotificationPayload).toHaveBeenCalledWith(
			'notification-1',
			expect.objectContaining({ kind: 'automation_run', status: 'revoked' }),
		);
		expect(mocks.markAutomationRunStepRevoked).toHaveBeenCalledWith(stepId);
		expect(result).toEqual({ step: { ...step, status: 'revoked' }, revoked: true });
	});

	it('recalls a recorded Slack message', async () => {
		const step = {
			id: stepId,
			runId,
			status: 'succeeded',
			externalType: 'slack_message',
			externalId: '123.456',
			destination: 'C0123456789',
			notificationId: null,
		};
		mocks.getAutomationRunStep.mockResolvedValueOnce(step).mockResolvedValueOnce({ ...step, status: 'revoked' });

		const result = await revokeAutomationRunStep(projectId, userId, runId, stepId);

		expect(mocks.deleteSlackMessage).toHaveBeenCalledWith(projectId, 'C0123456789', '123.456');
		expect(mocks.markAutomationRunStepRevoked).toHaveBeenCalledWith(stepId);
		expect(result.revoked).toBe(true);
	});

	it('does not pretend email can be recalled', async () => {
		const step = {
			id: stepId,
			runId,
			status: 'succeeded',
			externalType: 'email',
			externalId: null,
			destination: 'owner@example.com',
			notificationId: 'notification-1',
		};
		mocks.getAutomationRunStep.mockResolvedValue(step);

		const result = await revokeAutomationRunStep(projectId, userId, runId, stepId);

		expect(result.revoked).toBe(false);
		expect(result.message).toContain('Email');
		expect(mocks.setAutomationRunStepRevokeError).toHaveBeenCalledWith(stepId, expect.stringContaining('Email'));
		expect(mocks.markAutomationRunStepRevoked).not.toHaveBeenCalled();
		expect(mocks.deleteNotificationById).not.toHaveBeenCalled();
	});

	it('rejects steps from another run', async () => {
		mocks.getAutomationRunStep.mockResolvedValue({ id: stepId, runId: 'other-run', status: 'succeeded' });
		await expect(revokeAutomationRunStep(projectId, userId, runId, stepId)).rejects.toMatchObject({
			codeMessage: 'NOT_FOUND',
		});
		expect(mocks.markAutomationRunStepRevoked).not.toHaveBeenCalled();
	});
});
