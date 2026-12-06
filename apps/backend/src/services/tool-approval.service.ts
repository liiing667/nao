import type { DBToolApproval } from '../db/abstractSchema';
import * as toolApprovalQueries from '../queries/tool-approval.queries';
import { HandlerError } from '../utils/error';

/**
 * Agent tool approval with side-effect deduplication.
 *
 * Tools with side effects (file writes) wait for a durable human decision bound to the chat (task), the
 * message and the tool call, versioned by `decisionVersion`. Every other tool keeps running automatically
 * under the existing rules and never touches this flow.
 *
 * The same approval submitted from two windows resolves to exactly one decision and one execution:
 * the decision is a conditional update on the version both windows saw, so only the first one lands,
 * and the execution itself is claimed by a single `approved` → `executing` transition.
 */

/** Tools whose calls wait for a human decision. Everything else runs automatically as before. */
export const APPROVAL_REQUIRED_TOOLS: ReadonlySet<string> = new Set(['write', 'str_replace']);

export const toolRequiresApproval = (toolName: string): boolean => APPROVAL_REQUIRED_TOOLS.has(toolName);

/** Runs the approved tool call. Injected so the decision flow stays independent of the tool runtime. */
export type ApprovedToolExecutor = (toolName: string, input: unknown, approval: DBToolApproval) => Promise<unknown>;

export interface ToolApprovalRequestInput {
	chatId: string;
	messageId?: string | null;
	toolCallId: string;
	toolName: string;
	input: unknown;
}

export interface ToolApprovalRequestResult {
	requiresApproval: boolean;
	approval?: DBToolApproval;
	/** False when the pending approval already existed (retry, reconnect or second window). */
	created?: boolean;
}

export const requestToolApproval = async (input: ToolApprovalRequestInput): Promise<ToolApprovalRequestResult> => {
	if (!toolRequiresApproval(input.toolName)) {
		return { requiresApproval: false };
	}
	const { approval, created } = await toolApprovalQueries.requestToolApproval({
		chatId: input.chatId,
		messageId: input.messageId ?? null,
		toolCallId: input.toolCallId,
		toolName: input.toolName,
		proposedInput: input.input,
	});
	return { requiresApproval: true, approval, created };
};

export interface SubmitToolApprovalDecisionInput {
	toolCallId: string;
	/** The decision version the decider saw when confirming; a stale version never overwrites a newer decision. */
	expectedDecisionVersion: number;
	approved: boolean;
	reason?: string | null;
	/** Parameters edited before confirming; kept as the proposed input, notably after a rejection. */
	input?: unknown;
	decidedBy: string;
}

export interface SubmitToolApprovalDecisionResult {
	approval: DBToolApproval;
	/** True when another window had already recorded this decision; its outcome is returned as-is. */
	deduplicated: boolean;
	/** True only for the single submission that ran the tool. */
	executed: boolean;
	toolOutput?: unknown;
	toolErrorText?: string;
}

export const submitToolApprovalDecision = async (
	input: SubmitToolApprovalDecisionInput,
	executeApprovedTool: ApprovedToolExecutor,
): Promise<SubmitToolApprovalDecisionResult> => {
	const current = await toolApprovalQueries.getToolApproval(input.toolCallId);
	if (!current) {
		throw new HandlerError('NOT_FOUND', `No approval requested for tool call ${input.toolCallId}.`);
	}

	const decided = await toolApprovalQueries.decideToolApproval({
		toolCallId: input.toolCallId,
		expectedDecisionVersion: input.expectedDecisionVersion,
		approved: input.approved,
		reason: input.reason ?? null,
		proposedInput: input.input,
		decidedBy: input.decidedBy,
	});

	if (!decided) {
		// Another window decided this version first (or the decider acted on a stale version):
		// return the stored decision, never a second side effect.
		const existing = await toolApprovalQueries.getToolApproval(input.toolCallId);
		return { approval: existing!, deduplicated: true, executed: false };
	}

	if (!input.approved) {
		// Rejection: the decision is durable and the (possibly edited) parameters stay on the
		// approval, so the user can adjust them and submit a new decision version later.
		return { approval: decided, deduplicated: false, executed: false };
	}

	const claimed = await toolApprovalQueries.claimToolApprovalExecution(input.toolCallId, decided.decisionVersion);
	if (!claimed) {
		const existing = await toolApprovalQueries.getToolApproval(input.toolCallId);
		return { approval: existing!, deduplicated: true, executed: false };
	}

	const toolInput = input.input !== undefined ? input.input : decided.proposedInput;
	try {
		const toolOutput = await executeApprovedTool(decided.toolName, toolInput, decided);
		const executed = await toolApprovalQueries.completeToolApprovalExecution(
			input.toolCallId,
			decided.decisionVersion,
		);
		await toolApprovalQueries.recordToolApprovalOutcome({ toolCallId: input.toolCallId, toolOutput });
		return { approval: executed!, deduplicated: false, executed: true, toolOutput };
	} catch (error) {
		const toolErrorText = error instanceof Error ? error.message : String(error);
		const executed = await toolApprovalQueries.completeToolApprovalExecution(
			input.toolCallId,
			decided.decisionVersion,
		);
		await toolApprovalQueries.recordToolApprovalOutcome({ toolCallId: input.toolCallId, toolErrorText });
		return { approval: executed!, deduplicated: false, executed: true, toolErrorText };
	}
};

/** Reconnection view: pending approvals stay pending — only a stored decision rehydrates as decided. */
export const getToolApprovalView = async (toolCallId: string) => {
	const approval = await toolApprovalQueries.getToolApproval(toolCallId);
	if (!approval) {
		return undefined;
	}
	return toToolApprovalView(approval);
};

export const listPendingToolApprovalViews = async (chatId: string) => {
	const pending = await toolApprovalQueries.listPendingToolApprovals(chatId);
	return pending.map(toToolApprovalView);
};

export interface ToolApprovalView {
	id: string;
	chatId: string;
	messageId: string | null;
	toolCallId: string;
	toolName: string;
	/** The parameters to confirm or edit; preserved across rejections. */
	proposedInput: unknown;
	status: DBToolApproval['status'];
	decisionVersion: number;
	/** Null while pending: a reconnected client must not treat an undecided approval as approved. */
	approved: boolean | null;
	reason: string | null;
	decidedBy: string | null;
	decidedAt: Date | null;
	executedAt: Date | null;
}

const toToolApprovalView = (approval: DBToolApproval): ToolApprovalView => ({
	id: approval.id,
	chatId: approval.chatId,
	messageId: approval.messageId,
	toolCallId: approval.toolCallId,
	toolName: approval.toolName,
	proposedInput: approval.proposedInput,
	status: approval.status,
	decisionVersion: approval.decisionVersion,
	approved: approvedOf(approval.status),
	reason: approval.reason,
	decidedBy: approval.decidedBy,
	decidedAt: approval.decidedAt,
	executedAt: approval.executedAt,
});

const approvedOf = (status: DBToolApproval['status']): boolean | null => {
	if (status === 'pending') {
		return null;
	}
	return status !== 'rejected';
};
