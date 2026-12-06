import { and, asc, desc, eq, inArray } from 'drizzle-orm';

import s, { type DBAutomationRunStep, type NewAutomationRunStep } from '../db/abstractSchema';
import { db } from '../db/db';
import type { AutomationRunStepStatus } from '../types/automation';

export const createAutomationRunStep = async (data: NewAutomationRunStep): Promise<DBAutomationRunStep> => {
	const [created] = await db.insert(s.automationRunStep).values(data).returning().execute();
	return created;
};

export const getAutomationRunStepByKey = async (
	runId: string,
	stepKey: string,
): Promise<DBAutomationRunStep | null> => {
	const [row] = await db
		.select()
		.from(s.automationRunStep)
		.where(and(eq(s.automationRunStep.runId, runId), eq(s.automationRunStep.stepKey, stepKey)))
		.limit(1)
		.execute();
	return row ?? null;
};

export const getAutomationRunStep = async (stepId: string): Promise<DBAutomationRunStep | null> => {
	const [row] = await db
		.select()
		.from(s.automationRunStep)
		.where(eq(s.automationRunStep.id, stepId))
		.limit(1)
		.execute();
	return row ?? null;
};

export const listAutomationRunSteps = async (runId: string): Promise<DBAutomationRunStep[]> => {
	return db
		.select()
		.from(s.automationRunStep)
		.where(eq(s.automationRunStep.runId, runId))
		.orderBy(asc(s.automationRunStep.sequence), asc(s.automationRunStep.createdAt), asc(s.automationRunStep.id))
		.execute();
};

export const nextAutomationRunStepSequence = async (runId: string): Promise<number> => {
	const [row] = await db
		.select({ sequence: s.automationRunStep.sequence })
		.from(s.automationRunStep)
		.where(eq(s.automationRunStep.runId, runId))
		.orderBy(desc(s.automationRunStep.sequence))
		.limit(1)
		.execute();
	return (row?.sequence ?? 0) + 1;
};

export const completeAutomationRunStep = async (
	stepId: string,
	result: {
		status: Extract<AutomationRunStepStatus, 'succeeded' | 'failed'>;
		outputJson?: unknown;
		externalType?: string | null;
		externalId?: string | null;
		destination?: string | null;
		errorMessage?: string | null;
	},
): Promise<void> => {
	await db
		.update(s.automationRunStep)
		.set({
			status: result.status,
			outputJson: result.outputJson,
			externalType: result.externalType ?? null,
			externalId: result.externalId ?? null,
			destination: result.destination ?? null,
			errorMessage: result.errorMessage ?? null,
			completedAt: new Date(),
		})
		.where(eq(s.automationRunStep.id, stepId))
		.execute();
};

export const markAutomationRunStepCancelled = async (stepId: string, errorMessage?: string): Promise<void> => {
	await db
		.update(s.automationRunStep)
		.set({
			status: 'cancelled',
			errorMessage: errorMessage ?? null,
			completedAt: new Date(),
		})
		.where(and(eq(s.automationRunStep.id, stepId), inArray(s.automationRunStep.status, ['pending', 'running'])))
		.execute();
};

export const cancelAutomationRunSteps = async (runId: string): Promise<number> => {
	const rows = await db
		.update(s.automationRunStep)
		.set({ status: 'cancelled', completedAt: new Date(), errorMessage: 'Cancelled by user.' })
		.where(and(eq(s.automationRunStep.runId, runId), inArray(s.automationRunStep.status, ['pending', 'running'])))
		.returning({ id: s.automationRunStep.id })
		.execute();
	return rows.length;
};

export const markInterruptedAutomationRunSteps = async (runId?: string): Promise<number> => {
	const conditions = [inArray(s.automationRunStep.status, ['pending', 'running'])];
	if (runId) {
		conditions.push(eq(s.automationRunStep.runId, runId));
	}
	const rows = await db
		.update(s.automationRunStep)
		.set({
			status: 'failed',
			errorMessage: 'The run stopped before this step recorded its result.',
			completedAt: new Date(),
		})
		.where(and(...conditions))
		.returning({ id: s.automationRunStep.id })
		.execute();
	return rows.length;
};

export const markAutomationRunStepRevoked = async (
	stepId: string,
	result: { revokeError?: string | null } = {},
): Promise<void> => {
	await db
		.update(s.automationRunStep)
		.set({
			status: 'revoked',
			revokedAt: new Date(),
			revokeError: result.revokeError ?? null,
			completedAt: new Date(),
		})
		.where(eq(s.automationRunStep.id, stepId))
		.execute();
};

export const setAutomationRunStepRevokeError = async (stepId: string, revokeError: string): Promise<void> => {
	await db.update(s.automationRunStep).set({ revokeError }).where(eq(s.automationRunStep.id, stepId)).execute();
};

export const setAutomationRunStepNotification = async (stepId: string, notificationId: string): Promise<void> => {
	await db.update(s.automationRunStep).set({ notificationId }).where(eq(s.automationRunStep.id, stepId)).execute();
};
