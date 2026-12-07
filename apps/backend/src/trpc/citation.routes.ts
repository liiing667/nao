import type { CitationEvidence } from '@nao/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';

import { getProjectIdByQueryId } from '../queries/chat.queries';
import { getCitationEvidence } from '../queries/citation.queries';
import { getPinnedQueryPartByToolCallId } from '../queries/execute-sql.queries';
import { projectProtectedProcedure } from './trpc';

export const citationRoutes = {
	get: projectProtectedProcedure
		.input(z.object({ queryId: z.string(), column: z.string(), toolCallId: z.string().optional() }))
		.query(async ({ input, ctx }): Promise<CitationEvidence> => {
			if (input.toolCallId) {
				const pinned = await getPinnedQueryPartByToolCallId(input.toolCallId);
				if (!pinned) {
					// The evidence was cleaned up: say so explicitly instead of showing a newer result.
					return {
						status: 'invalidated',
						queryId: input.queryId,
						column: input.column,
						toolCallId: input.toolCallId,
						sql_query: '',
						database_id: '',
						tables: [],
						column_lineage: { name: input.column, source_name: '', sources: [] },
					};
				}
				if (pinned.projectId !== ctx.project.id) {
					throw new TRPCError({ code: 'FORBIDDEN', message: 'Query does not belong to this project.' });
				}
			} else {
				const projectId = await getProjectIdByQueryId(input.queryId);
				if (projectId && projectId !== ctx.project.id) {
					throw new TRPCError({ code: 'FORBIDDEN', message: 'Query does not belong to this project.' });
				}
			}

			const evidence = await getCitationEvidence(input.queryId, input.column, input.toolCallId);
			return {
				status: evidence.status,
				queryId: input.queryId,
				column: input.column,
				...(evidence.tool_call_id ? { toolCallId: evidence.tool_call_id } : {}),
				sql_query: evidence.sql_query,
				database_id: evidence.database_id,
				tables: evidence.tables,
				column_lineage: evidence.column_lineage,
				...(typeof evidence.executed_at === 'number' ? { executedAt: evidence.executed_at } : {}),
				...(typeof evidence.row_count === 'number' ? { rowCount: evidence.row_count } : {}),
				...(evidence.columns ? { columns: evidence.columns } : {}),
			};
		}),
};
