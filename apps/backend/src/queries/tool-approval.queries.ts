import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import s, { type DBToolApproval, type NewToolApproval } from '../db/abstractSchema';
import { db } from '../db/db';
import { databaseNow } from './database-time';

/**
 * Durable storage for human tool approvals. Every approval is bound to a chat (the task), a message and
 * exactly one tool call, and every decision bumps `decisionVersion`. All state transitions are conditional
 * updates, so two windows submitting the same approval cannot both win and a side effect runs at most once.
 */

export const getToolApproval = async (toolCallId: string): Promise<DBToolApproval | undefined> => {
	const rows = await db.select().from(s.toolApproval).where(eq(s.toolApproval.toolCallId, toolCallId)).execute();
	return rows[0];
};

export const listToolApprovalsByChatId = async (chatId: string): Promise<DBToolApproval[]> => {
	return db
		.select()
		.from(s.toolApproval)
		.where(eq(s.toolApproval.chatId, chatId))
		.orderBy(asc(s.toolApproval.createdAt))
		.execute();
};

export const listPendingToolApprovals = async (chatId: string): Promise<DBToolApproval[]> => {
	return db
		.select()
		.from(s.toolApproval)
		.where(and(eq(s.toolApproval.chatId, chatId), eq(s.toolApproval.status, 'pending')))
		.orderBy(asc(s.toolApproval.createdAt))
		.execute();
};

/**
 * Registers a pending approval for a tool call. The insert is keyed on the unique `toolCallId`, so a
 * duplicate request (retry, reconnect, second window) returns the existing row instead of a second approval.
 */
export const requestToolApproval = async (
	values: Omit<NewToolApproval, 'status' | 'decisionVersion'>,
): Promise<{ approval: DBToolApproval; created: boolean }> => {
	const inserted = await db
		.insert(s.toolApproval)
		.values({ ...values, status: 'pending', decisionVersion: 0 })
		.onConflictDoNothing({ target: s.toolApproval.toolCallId })
		.returning()
		.execute();
	if (inserted.length > 0) {
		return { approval: inserted[0], created: true };
	}
	const existing = await getToolApproval(values.toolCallId);
	if (!existing) {
		throw new Error(`Tool approval for tool call ${values.toolCallId} could not be read back after insert.`);
	}
	return { approval: existing, created: false };
};

export interface DecideToolApprovalInput {
	toolCallId: string;
	/** The version the decider saw; a stale version matches no row and the decision is not recorded. */
	expectedDecisionVersion: number;
	approved: boolean;
	reason?: string | null;
	/** Edited parameters, kept as the new proposed input (notably after a rejection). */
	proposedInput?: unknown;
	decidedBy: string;
}

/**
 * Records a decision atomically: the update only matches a row still awaiting this exact decision version
 * (`pending`, or `rejected` when the user edits the parameters and decides again). When two windows submit
 * the same approval concurrently, exactly one update matches; the other returns `undefined` and the caller
 * re-reads the stored decision instead of running the side effect a second time.
 */
export const decideToolApproval = async (input: DecideToolApprovalInput): Promise<DBToolApproval | undefined> => {
	const rows = await db
		.update(s.toolApproval)
		.set({
			status: input.approved ? 'approved' : 'rejected',
			decisionVersion: sql`${s.toolApproval.decisionVersion} + 1`,
			reason: input.reason ?? null,
			...(input.proposedInput !== undefined ? { proposedInput: input.proposedInput } : {}),
			decidedBy: input.decidedBy,
			decidedAt: sql`${databaseNow}`,
		})
		.where(
			and(
				eq(s.toolApproval.toolCallId, input.toolCallId),
				eq(s.toolApproval.decisionVersion, input.expectedDecisionVersion),
				inArray(s.toolApproval.status, ['pending', 'rejected']),
			),
		)
		.returning()
		.execute();
	return rows[0];
};

/**
 * Claims the single execution of an approved tool call. Only the first claim transitions
 * `approved` → `executing`; every later claim (a duplicate window, a retry) matches no row.
 */
export const claimToolApprovalExecution = async (
	toolCallId: string,
	decisionVersion: number,
): Promise<DBToolApproval | undefined> => {
	const rows = await db
		.update(s.toolApproval)
		.set({ status: 'executing' })
		.where(
			and(
				eq(s.toolApproval.toolCallId, toolCallId),
				eq(s.toolApproval.decisionVersion, decisionVersion),
				eq(s.toolApproval.status, 'approved'),
			),
		)
		.returning()
		.execute();
	return rows[0];
};

export const completeToolApprovalExecution = async (
	toolCallId: string,
	decisionVersion: number,
): Promise<DBToolApproval | undefined> => {
	const rows = await db
		.update(s.toolApproval)
		.set({ status: 'executed', executedAt: sql`${databaseNow}` })
		.where(
			and(
				eq(s.toolApproval.toolCallId, toolCallId),
				eq(s.toolApproval.decisionVersion, decisionVersion),
				eq(s.toolApproval.status, 'executing'),
			),
		)
		.returning()
		.execute();
	return rows[0];
};

/**
 * Writes the tool outcome back onto the single message part of the tool call (the tool result card).
 * `message_part.tool_call_id` is unique, so the result is recorded exactly once no matter how many
 * windows submitted the approval.
 */
export const recordToolApprovalOutcome = async (outcome: {
	toolCallId: string;
	toolOutput?: unknown;
	toolErrorText?: string | null;
}): Promise<void> => {
	await db
		.update(s.messagePart)
		.set({
			toolState: outcome.toolErrorText ? 'output-error' : 'output-available',
			...(outcome.toolOutput !== undefined ? { toolOutput: outcome.toolOutput } : {}),
			toolErrorText: outcome.toolErrorText ?? null,
		})
		.where(eq(s.messagePart.toolCallId, outcome.toolCallId))
		.execute();
};
