import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';

import { tools } from '../agents/tools';
import * as chatQueries from '../queries/chat.queries';
import * as toolApprovalQueries from '../queries/tool-approval.queries';
import { buildToolContext } from '../services/agent';
import {
	type ApprovedToolExecutor,
	getToolApprovalView,
	listPendingToolApprovalViews,
	requestToolApproval,
	submitToolApprovalDecision,
	toolRequiresApproval,
} from '../services/tool-approval.service';
import { HandlerError } from '../utils/error';
import { protectedProcedure } from './trpc';

/**
 * Human tool approvals ("智能体工具审批与副作用去重"): a side-effect tool call waits for a durable,
 * versioned decision bound to its chat, message and tool call. Two windows submitting the same approval
 * resolve to one decision and one execution; automatic tools never enter this flow.
 */

const assertChatOwnership = async (chatId: string, userId: string) => {
	const ownerId = await chatQueries.getChatOwnerId(chatId);
	if (!ownerId) {
		throw new TRPCError({ code: 'NOT_FOUND', message: `Chat with id ${chatId} not found.` });
	}
	if (ownerId !== userId) {
		throw new TRPCError({ code: 'FORBIDDEN', message: `You are not authorized to access this chat.` });
	}
};

const assertApprovalOwnership = async (toolCallId: string, userId: string) => {
	const approval = await toolApprovalQueries.getToolApproval(toolCallId);
	if (!approval) {
		throw new TRPCError({ code: 'NOT_FOUND', message: `No approval requested for tool call ${toolCallId}.` });
	}
	await assertChatOwnership(approval.chatId, userId);
	return approval;
};

/** Runs an approved tool once, with the same context the agent run would have used. */
const executeApprovedTool: ApprovedToolExecutor = async (toolName, input, approval) => {
	const tool = tools[toolName as keyof typeof tools];
	if (!tool?.execute) {
		throw new HandlerError('BAD_REQUEST', `Tool ${toolName} cannot be executed after approval.`);
	}
	const projectId = await chatQueries.getActiveChatProjectId(approval.chatId);
	if (!projectId || !approval.decidedBy) {
		throw new HandlerError('BAD_REQUEST', `Tool call ${approval.toolCallId} is missing its chat context.`);
	}
	const context = await buildToolContext({
		projectId,
		userId: approval.decidedBy,
		chatId: approval.chatId,
		querySource: 'web',
	});
	return tool.execute(input as never, {
		toolCallId: approval.toolCallId,
		messages: [],
		experimental_context: context,
	}) as Promise<unknown>;
};

const toTRPCError = (error: unknown): never => {
	if (error instanceof HandlerError) {
		throw new TRPCError({ code: error.codeMessage, message: error.message });
	}
	throw error;
};

export const toolApprovalRoutes = {
	/** Registers the pending approval of a side-effect tool call; idempotent per tool call. */
	request: protectedProcedure
		.input(
			z.object({
				chatId: z.string(),
				messageId: z.string().nullish(),
				toolCallId: z.string(),
				toolName: z.string(),
				input: z.unknown(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			await assertChatOwnership(input.chatId, ctx.user.id);
			return requestToolApproval({ ...input, messageId: input.messageId ?? null });
		}),

	/**
	 * Records the human decision for a tool call. Submitting the same approval from two windows is safe:
	 * exactly one submission records the decision and runs the tool, the other gets `deduplicated: true`
	 * with the stored outcome. A rejection keeps the (editable) parameters for a later decision version.
	 */
	submitDecision: protectedProcedure
		.input(
			z.object({
				toolCallId: z.string(),
				expectedDecisionVersion: z.number().int().min(0),
				approved: z.boolean(),
				reason: z.string().nullish(),
				input: z.unknown().optional(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			await assertApprovalOwnership(input.toolCallId, ctx.user.id);
			try {
				return await submitToolApprovalDecision(
					{
						toolCallId: input.toolCallId,
						expectedDecisionVersion: input.expectedDecisionVersion,
						approved: input.approved,
						reason: input.reason ?? null,
						input: input.input,
						decidedBy: ctx.user.id,
					},
					executeApprovedTool,
				);
			} catch (error) {
				return toTRPCError(error);
			}
		}),

	/** Message details: the durable decision of one tool call (pending approvals have `approved: null`). */
	get: protectedProcedure.input(z.object({ toolCallId: z.string() })).query(async ({ input, ctx }) => {
		await assertApprovalOwnership(input.toolCallId, ctx.user.id);
		return getToolApprovalView(input.toolCallId);
	}),

	/** Reconnection view: the approvals of a chat still waiting for a decision. */
	listPending: protectedProcedure.input(z.object({ chatId: z.string() })).query(async ({ input, ctx }) => {
		await assertChatOwnership(input.chatId, ctx.user.id);
		return listPendingToolApprovalViews(input.chatId);
	}),

	requiresApproval: protectedProcedure
		.input(z.object({ toolName: z.string() }))
		.query(({ input }) => ({ requiresApproval: toolRequiresApproval(input.toolName) })),
};
