import '../../src/env';

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { getToolApproval, listPendingToolApprovals } from '../../src/queries/tool-approval.queries';
import {
	getToolApprovalView,
	listPendingToolApprovalViews,
	requestToolApproval,
	submitToolApprovalDecision,
	toolRequiresApproval,
} from '../../src/services/tool-approval.service';
import { convertDBPartToUIPart } from '../../src/utils/chat-message-part-mappings';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDb } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDb() };
});

const USER_ID = 'approval-user';
const PROJECT_ID = 'approval-project';
const CHAT_ID = 'approval-chat';
const MESSAGE_ID = 'approval-message';
const TOOL_CALL_ID = 'approval-tool-call';

const WRITE_INPUT = { file_path: '/home/report.md', content: '# quarterly report' };

/** The tool result card: one message part per tool call, written back exactly once. */
const getToolResultCard = async (toolCallId: string) =>
	db.select().from(s.messagePart).where(eq(s.messagePart.toolCallId, toolCallId)).execute();

const seedChatWithToolCall = async (toolCallId: string, toolName = 'write') => {
	await db.insert(s.user).values({ id: USER_ID, name: 'User', email: 'user@example.com' });
	await db.insert(s.project).values({ id: PROJECT_ID, name: 'Project', type: 'local', path: '/tmp/project' });
	await db.insert(s.chat).values({ id: CHAT_ID, projectId: PROJECT_ID, userId: USER_ID });
	await db.insert(s.chatMessage).values({ id: MESSAGE_ID, chatId: CHAT_ID, role: 'assistant' });
	await db.insert(s.messagePart).values({
		messageId: MESSAGE_ID,
		order: 0,
		type: `tool-${toolName}`,
		toolCallId,
		toolName,
		toolState: 'approval-requested',
		toolInput: WRITE_INPUT,
	});
};

beforeEach(async () => {
	await db.delete(s.toolApproval);
	await db.delete(s.messagePart);
	await db.delete(s.chatMessage);
	await db.delete(s.chat);
	await db.delete(s.project);
	await db.delete(s.user);
});

afterAll(() => {
	db.$client.close();
});

describe('智能体工具审批与副作用去重 (tool approval with side-effect dedup)', () => {
	it('binds the pending approval durably to the chat, message and tool call', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);

		const result = await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});

		expect(result).toMatchObject({ requiresApproval: true, created: true });
		const approval = (await getToolApproval(TOOL_CALL_ID))!;
		expect(approval).toMatchObject({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			status: 'pending',
			decisionVersion: 0,
			proposedInput: WRITE_INPUT,
		});
	});

	it('deduplicates the approval request itself across reconnects', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);

		const first = await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});
		const second = await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});

		expect(first.created).toBe(true);
		expect(second.created).toBe(false);
		expect(second.approval?.id).toBe(first.approval?.id);
		expect(await db.select().from(s.toolApproval).execute()).toHaveLength(1);
	});

	it('runs the tool exactly once when two windows submit the same approval', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);
		await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});

		const executeApprovedTool = vi.fn(async () => ({ path: '/home/report.md', size: 17 }));

		// Two windows submit the same approval (same decision version) concurrently.
		const [windowA, windowB] = await Promise.all([
			submitToolApprovalDecision(
				{ toolCallId: TOOL_CALL_ID, expectedDecisionVersion: 0, approved: true, decidedBy: USER_ID },
				executeApprovedTool,
			),
			submitToolApprovalDecision(
				{ toolCallId: TOOL_CALL_ID, expectedDecisionVersion: 0, approved: true, decidedBy: USER_ID },
				executeApprovedTool,
			),
		]);

		// Exactly one window decided and executed; the other got the stored outcome.
		expect([windowA.deduplicated, windowB.deduplicated].sort()).toEqual([false, true]);
		expect([windowA.executed, windowB.executed].sort()).toEqual([false, true]);
		expect(executeApprovedTool).toHaveBeenCalledTimes(1);

		// The durable decision: one approval, one version, executed once.
		const approval = (await getToolApproval(TOOL_CALL_ID))!;
		expect(approval).toMatchObject({ status: 'executed', decisionVersion: 1, decidedBy: USER_ID });
		expect(approval.executedAt).not.toBeNull();

		// The tool result card holds the single result; the message keeps exactly one part for the call.
		const cards = await getToolResultCard(TOOL_CALL_ID);
		expect(cards).toHaveLength(1);
		expect(cards[0]).toMatchObject({
			toolState: 'output-available',
			toolOutput: { path: '/home/report.md', size: 17 },
		});

		// Message details show the single decision.
		const view = (await getToolApprovalView(TOOL_CALL_ID))!;
		expect(view).toMatchObject({ status: 'executed', approved: true, decisionVersion: 1 });
	});

	it('keeps a rejection durable and the parameters editable for the next decision version', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);
		await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});
		const executeApprovedTool = vi.fn(async () => ({ path: '/home/report-v2.md', size: 21 }));

		const rejected = await submitToolApprovalDecision(
			{
				toolCallId: TOOL_CALL_ID,
				expectedDecisionVersion: 0,
				approved: false,
				reason: 'wrong quarter',
				decidedBy: USER_ID,
			},
			executeApprovedTool,
		);

		expect(rejected).toMatchObject({ deduplicated: false, executed: false });
		expect(rejected.approval).toMatchObject({ status: 'rejected', decisionVersion: 1, reason: 'wrong quarter' });
		expect(executeApprovedTool).not.toHaveBeenCalled();
		// The proposed parameters survive the rejection so the user can edit them.
		expect(rejected.approval.proposedInput).toEqual(WRITE_INPUT);

		// The user edits the parameters and confirms again, against the new decision version.
		const editedInput = { file_path: '/home/report-v2.md', content: '# updated quarterly report' };
		const approved = await submitToolApprovalDecision(
			{
				toolCallId: TOOL_CALL_ID,
				expectedDecisionVersion: 1,
				approved: true,
				input: editedInput,
				decidedBy: USER_ID,
			},
			executeApprovedTool,
		);

		expect(approved).toMatchObject({ deduplicated: false, executed: true });
		expect(approved.approval).toMatchObject({ status: 'executed', decisionVersion: 2, proposedInput: editedInput });
		expect(executeApprovedTool).toHaveBeenCalledTimes(1);
		expect(executeApprovedTool).toHaveBeenCalledWith('write', editedInput, expect.anything());

		const cards = await getToolResultCard(TOOL_CALL_ID);
		expect(cards).toHaveLength(1);
		expect(cards[0].toolState).toBe('output-available');
	});

	it('ignores a decision submitted against a stale version', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);
		await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});
		const executeApprovedTool = vi.fn(async () => ({}));

		await submitToolApprovalDecision(
			{ toolCallId: TOOL_CALL_ID, expectedDecisionVersion: 0, approved: false, decidedBy: USER_ID },
			executeApprovedTool,
		);
		const stale = await submitToolApprovalDecision(
			{ toolCallId: TOOL_CALL_ID, expectedDecisionVersion: 0, approved: true, decidedBy: USER_ID },
			executeApprovedTool,
		);

		expect(stale).toMatchObject({ deduplicated: true, executed: false });
		expect(stale.approval).toMatchObject({ status: 'rejected', decisionVersion: 1 });
		expect(executeApprovedTool).not.toHaveBeenCalled();
	});

	it('does not treat a pending approval as approved after a reconnect', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);
		await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});

		// The reconnection view keeps the confirmation pending.
		const view = (await getToolApprovalView(TOOL_CALL_ID))!;
		expect(view).toMatchObject({ status: 'pending', approved: null, decisionVersion: 0 });
		expect(await listPendingToolApprovalViews(CHAT_ID)).toHaveLength(1);
		expect(await listPendingToolApprovals(CHAT_ID)).toHaveLength(1);

		// And the rehydrated message part carries no approval response yet.
		const [part] = await getToolResultCard(TOOL_CALL_ID);
		const uiPart = convertDBPartToUIPart(part) as { approval?: { approved: boolean } };
		expect(uiPart.approval).toBeUndefined();
	});

	it('rehydrates a stored rejection as rejected, never as approved', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);
		await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});
		await submitToolApprovalDecision(
			{ toolCallId: TOOL_CALL_ID, expectedDecisionVersion: 0, approved: false, decidedBy: USER_ID },
			vi.fn(),
		);

		// Persist the decision on the message part the way the chat save does, then reload it.
		const approval = (await getToolApproval(TOOL_CALL_ID))!;
		await db
			.update(s.messagePart)
			.set({
				toolState: 'output-denied',
				toolApprovalId: approval.id,
				toolApprovalApproved: false,
				toolApprovalReason: approval.reason,
			})
			.where(eq(s.messagePart.toolCallId, TOOL_CALL_ID))
			.execute();

		const [part] = await getToolResultCard(TOOL_CALL_ID);
		const uiPart = convertDBPartToUIPart(part) as { approval?: { approved: boolean } };
		expect(uiPart.approval).toMatchObject({ approved: false });
	});

	it('leaves automatic tools on the existing rules, with no approval row at all', async () => {
		await seedChatWithToolCall('auto-tool-call', 'read');

		expect(toolRequiresApproval('read')).toBe(false);
		const result = await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: 'auto-tool-call',
			toolName: 'read',
			input: { file_path: '/home/report.md' },
		});

		expect(result).toEqual({ requiresApproval: false });
		expect(await db.select().from(s.toolApproval).execute()).toHaveLength(0);
	});

	it('records a failing side effect once, as a tool error', async () => {
		await seedChatWithToolCall(TOOL_CALL_ID);
		await requestToolApproval({
			chatId: CHAT_ID,
			messageId: MESSAGE_ID,
			toolCallId: TOOL_CALL_ID,
			toolName: 'write',
			input: WRITE_INPUT,
		});
		const executeApprovedTool = vi.fn(async () => {
			throw new Error('disk full');
		});

		const result = await submitToolApprovalDecision(
			{ toolCallId: TOOL_CALL_ID, expectedDecisionVersion: 0, approved: true, decidedBy: USER_ID },
			executeApprovedTool,
		);

		expect(result).toMatchObject({ executed: true, toolErrorText: 'disk full' });
		expect(executeApprovedTool).toHaveBeenCalledTimes(1);
		const cards = await getToolResultCard(TOOL_CALL_ID);
		expect(cards).toHaveLength(1);
		expect(cards[0]).toMatchObject({ toolState: 'output-error', toolErrorText: 'disk full' });
	});
});
