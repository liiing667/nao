import '../../src/env';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { failAutomationRun, reopenAutomationRunForRetry } from '../../src/queries/automation.queries';
import {
	cancelAutomationRunSteps,
	completeAutomationRunStep,
	createAutomationRunStep,
	getAutomationRunStepByKey,
	listAutomationRunSteps,
	markInterruptedAutomationRunSteps,
	nextAutomationRunStepSequence,
} from '../../src/queries/automation-run-step.queries';
import { listNotifications } from '../../src/queries/notification.queries';
import { createAutomationRunLedger } from '../../src/services/automation-run-ledger.service';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

vi.mock('../../src/services/license.service', () => ({
	hasFeature: vi.fn(() => true),
	LICENSE_FEATURES: {},
}));

vi.mock('../../src/utils/logger', () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const PROJECT_ID = 'automation-step-project';
const USER_ID = 'automation-step-user';
const AUTOMATION_ID = 'automation-step-automation';
const RUN_ID = 'automation-step-run';
const SCENARIO_RUN_ID = 'automation-recovery-scenario-run';

describe('automation run step queries', () => {
	beforeAll(async () => {
		await db.insert(s.user).values({ id: USER_ID, name: 'Step Owner', email: 'step-owner@example.com' });
		await db
			.insert(s.project)
			.values({ id: PROJECT_ID, name: 'Step Project', type: 'local', path: '/tmp/automation-steps' });
		await db
			.insert(s.automation)
			.values({ id: AUTOMATION_ID, projectId: PROJECT_ID, userId: USER_ID, title: 'Recovery', prompt: 'Run' });
		await db.insert(s.automationRun).values({ id: RUN_ID, automationId: AUTOMATION_ID });
	});

	afterAll(async () => {
		await db.delete(s.automationRun).where(eq(s.automationRun.id, RUN_ID)).execute();
		await db.delete(s.automation).where(eq(s.automation.id, AUTOMATION_ID)).execute();
		await db.delete(s.project).where(eq(s.project.id, PROJECT_ID)).execute();
		await db.delete(s.user).where(eq(s.user.id, USER_ID)).execute();
	});

	it('persists ordered checkpoints, completes external results, and cancels only active steps', async () => {
		const storyStep = await createAutomationRunStep({
			runId: RUN_ID,
			automationId: AUTOMATION_ID,
			stepKey: 'tool:story-call',
			sequence: 1,
			kind: 'story',
			toolName: 'story',
			status: 'running',
			inputJson: { title: 'Recovery story' },
		});
		const deliveryStep = await createAutomationRunStep({
			runId: RUN_ID,
			automationId: AUTOMATION_ID,
			stepKey: 'delivery:slack-call:C01',
			sequence: 2,
			kind: 'delivery',
			toolName: 'send_automation_slack_message',
			status: 'running',
			destination: 'C01',
			revocable: true,
		});

		expect(await nextAutomationRunStepSequence(RUN_ID)).toBe(3);
		await completeAutomationRunStep(storyStep.id, {
			status: 'succeeded',
			outputJson: { story_id: 'story-1' },
			externalType: 'story',
			externalId: 'story-1',
			destination: 'Recovery story',
		});

		await expect(getAutomationRunStepByKey(RUN_ID, 'tool:story-call')).resolves.toMatchObject({
			id: storyStep.id,
			status: 'succeeded',
			externalId: 'story-1',
		});

		const cancelledCount = await cancelAutomationRunSteps(RUN_ID);
		expect(cancelledCount).toBe(1);

		const steps = await listAutomationRunSteps(RUN_ID);
		expect(steps.map((step) => [step.sequence, step.status])).toEqual([
			[1, 'succeeded'],
			[2, 'cancelled'],
		]);
		expect(steps[1].id).toBe(deliveryStep.id);
	});

	it('marks steps left running by a stopped process as interrupted', async () => {
		const orphan = await createAutomationRunStep({
			runId: RUN_ID,
			automationId: AUTOMATION_ID,
			stepKey: 'tool:orphan-call',
			sequence: 3,
			kind: 'tool',
			toolName: 'execute_sql',
			status: 'running',
		});

		await markInterruptedAutomationRunSteps(RUN_ID);
		await expect(listAutomationRunSteps(RUN_ID)).resolves.toContainEqual(
			expect.objectContaining({ id: orphan.id, status: 'failed' }),
		);
	});

	it('resumes a crashed run without repeating committed story and notification side effects', async () => {
		await db.insert(s.automationRun).values({ id: SCENARIO_RUN_ID, automationId: AUTOMATION_ID });
		const ledger = createAutomationRunLedger({
			runId: SCENARIO_RUN_ID,
			automationId: AUTOMATION_ID,
			projectId: PROJECT_ID,
			ownerUserId: USER_ID,
			automationTitle: 'Recovery scenario',
		});
		let storyCreations = 0;
		let slackDeliveries = 0;
		let emailDeliveries = 0;

		await ledger.recordToolCall({
			name: 'story',
			toolCallId: 'story-call-1',
			input: { action: 'create', title: 'Weekly recovery story' },
			execute: async () => {
				storyCreations += 1;
				return { story_id: 'story-scenario-1', title: 'Weekly recovery story' };
			},
		});
		await ledger.recordDelivery({
			stepKey: 'delivery:slack-call-1:C01',
			parentToolCallId: 'slack-call-1',
			toolName: 'send_automation_slack_message',
			channel: 'slack',
			destination: 'C01',
			revocable: true,
			execute: async () => {
				slackDeliveries += 1;
				return {
					output: { channel: 'C01', ok: true, threadId: '123.456' },
					ok: true,
					externalType: 'slack_message',
					externalId: '123.456',
					destination: 'C01',
				};
			},
		});
		await createAutomationRunStep({
			runId: SCENARIO_RUN_ID,
			automationId: AUTOMATION_ID,
			stepKey: 'delivery:email-call-1:owner@example.com',
			sequence: 3,
			kind: 'delivery',
			toolName: 'send_automation_email',
			status: 'running',
			destination: 'owner@example.com',
			inputJson: { recipient: 'owner@example.com' },
		});
		await failAutomationRun(SCENARIO_RUN_ID, 'Simulated process crash after the external steps.');

		const reopened = await reopenAutomationRunForRetry(SCENARIO_RUN_ID);
		expect(reopened?.status).toBe('running');
		expect(reopened?.retryCount).toBe(1);
		await markInterruptedAutomationRunSteps(SCENARIO_RUN_ID);

		const checkpoint = await listAutomationRunSteps(SCENARIO_RUN_ID);
		const committedKeys = new Set(
			checkpoint.filter((step) => step.status === 'succeeded').map((step) => step.stepKey),
		);
		const unfinishedSteps = checkpoint.filter((step) => ['failed', 'running'].includes(step.status));
		expect([...committedKeys]).toEqual(expect.arrayContaining(['tool:story-call-1', 'delivery:slack-call-1:C01']));
		expect(unfinishedSteps.map((step) => step.stepKey)).toContain('delivery:email-call-1:owner@example.com');

		await ledger.recordDelivery({
			stepKey: 'delivery:email-call-2:owner@example.com',
			parentToolCallId: 'email-call-2',
			toolName: 'send_automation_email',
			channel: 'email',
			destination: 'owner@example.com',
			revocable: false,
			execute: async () => {
				emailDeliveries += 1;
				return { output: { recipient: 'owner@example.com' }, ok: true };
			},
		});

		expect(storyCreations).toBe(1);
		expect(slackDeliveries).toBe(1);
		expect(emailDeliveries).toBe(1);

		const finalSteps = await listAutomationRunSteps(SCENARIO_RUN_ID);
		expect(finalSteps).toHaveLength(4);
		expect(finalSteps.some((step) => step.externalType === 'story' && step.externalId === 'story-scenario-1')).toBe(
			true,
		);
		expect(finalSteps.find((step) => step.externalId === 'story-scenario-1')?.revocable).toBe(true);
		expect(finalSteps.some((step) => step.externalType === 'slack_message' && step.externalId === '123.456')).toBe(
			true,
		);

		const [runRow] = await db
			.select()
			.from(s.automationRun)
			.where(eq(s.automationRun.id, SCENARIO_RUN_ID))
			.execute();
		expect(runRow.integrationResults).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ type: 'slack', destination: 'C01', ok: true }),
				expect.objectContaining({ type: 'email', destination: 'owner@example.com', ok: true }),
			]),
		);

		const notifications = await listNotifications(USER_ID, PROJECT_ID, 50);
		const automationNotifications = notifications.filter(
			(notification) => notification.category === 'automation_run',
		);
		expect(automationNotifications).toHaveLength(2);
		expect(automationNotifications.map((notification) => notification.linkUrl)).toEqual(
			expect.arrayContaining([`/automation-runs/${SCENARIO_RUN_ID}`, `/automation-runs/${SCENARIO_RUN_ID}`]),
		);
		expect(automationNotifications.every((notification) => notification.payload?.kind === 'automation_run')).toBe(
			true,
		);
	});
});
