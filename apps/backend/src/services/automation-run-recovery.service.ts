import type { DBAutomationRun, DBAutomationRunStep } from '../db/abstractSchema';
import * as automationQueries from '../queries/automation.queries';
import * as automationRunStepQueries from '../queries/automation-run-step.queries';
import * as notificationQueries from '../queries/notification.queries';
import * as storyQueries from '../queries/story.queries';
import { HandlerError } from '../utils/error';
import { slackService } from './slack';

export type AutomationRunDetail = {
	run: DBAutomationRun;
	steps: DBAutomationRunStep[];
	automation: Awaited<ReturnType<typeof automationQueries.getAutomation>>;
};

export async function getAutomationRunDetail(
	projectId: string,
	userId: string,
	runId: string,
): Promise<AutomationRunDetail | null> {
	const run = await automationQueries.getProjectAutomationRun(projectId, runId);
	if (!run) {
		return null;
	}
	const automation = await automationQueries.getAutomation(projectId, userId, run.automationId, 'viewer');
	if (!automation) {
		return null;
	}
	const steps = await automationRunStepQueries.listAutomationRunSteps(runId);
	return { run, steps, automation };
}

export type RevokeAutomationRunStepResult = {
	step: DBAutomationRunStep;
	revoked: boolean;
	message?: string;
};

export async function revokeAutomationRunStep(
	projectId: string,
	userId: string,
	runId: string,
	stepId: string,
): Promise<RevokeAutomationRunStepResult> {
	const run = await automationQueries.getProjectAutomationRun(projectId, runId);
	if (!run) {
		throw new HandlerError('NOT_FOUND', `Automation run not found: ${runId}`);
	}
	const automation = await automationQueries.getAutomation(projectId, userId, run.automationId, 'editor');
	if (!automation) {
		throw new HandlerError('FORBIDDEN', 'You do not have permission to recover this automation run.');
	}

	const step = await automationRunStepQueries.getAutomationRunStep(stepId);
	if (!step || step.runId !== runId) {
		throw new HandlerError('NOT_FOUND', `Automation run step not found: ${stepId}`);
	}
	if (step.status === 'revoked') {
		return { step, revoked: true };
	}
	if (step.status !== 'succeeded') {
		throw new HandlerError('BAD_REQUEST', 'Only a successful external step can be revoked.');
	}

	if (step.externalType === 'email') {
		const message = 'Email deliveries cannot be recalled automatically.';
		await automationRunStepQueries.setAutomationRunStepRevokeError(step.id, message);
		return { step: (await automationRunStepQueries.getAutomationRunStep(step.id))!, revoked: false, message };
	}

	if (
		step.externalType === 'github_issue' ||
		step.externalType === 'github_pull_request' ||
		step.externalType === 'github_comment'
	) {
		const message =
			'GitHub objects remain available at their recorded URL; nao cannot delete or close them from the recovery page.';
		await automationRunStepQueries.setAutomationRunStepRevokeError(step.id, message);
		return { step: (await automationRunStepQueries.getAutomationRunStep(step.id))!, revoked: false, message };
	}

	try {
		if (step.externalType === 'story') {
			if (!step.externalId) {
				throw new Error('The story step has no recorded story id.');
			}
			await storyQueries.deleteStory(step.externalId);
		} else if (step.externalType === 'slack_message') {
			if (!step.destination || !step.externalId) {
				throw new Error('The Slack step has no recorded channel and message timestamp.');
			}
			await slackService.deleteMessage(automation.projectId, step.destination, step.externalId);
		} else if (step.notificationId) {
			await notificationQueries.deleteNotificationById(step.notificationId);
		} else {
			throw new Error(`This step type (${step.externalType ?? 'unknown'}) has no revocation action.`);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await automationRunStepQueries.setAutomationRunStepRevokeError(step.id, message);
		throw new HandlerError('SERVICE_UNAVAILABLE', `Could not revoke the external result: ${message}`);
	}

	if (step.notificationId && step.externalType !== 'notification') {
		const notification = await notificationQueries.getNotificationById(step.notificationId);
		if (notification) {
			await notificationQueries.updateNotificationPayload(step.notificationId, {
				...(notification.payload ?? {}),
				status: 'revoked',
				revokedAt: new Date().toISOString(),
			});
		}
	}

	await automationRunStepQueries.markAutomationRunStepRevoked(step.id);
	const revokedStep = await automationRunStepQueries.getAutomationRunStep(step.id);
	return { step: revokedStep!, revoked: true };
}
