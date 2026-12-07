import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getPinnedQueryPartByToolCallId: vi.fn(),
	getLatestExecuteSqlByQueryId: vi.fn(),
}));

vi.mock('../../src/queries/execute-sql.queries', () => ({
	getPinnedQueryPartByToolCallId: mocks.getPinnedQueryPartByToolCallId,
	getLatestExecuteSqlByQueryId: mocks.getLatestExecuteSqlByQueryId,
}));

vi.mock('node-sql-parser', () => ({
	Parser: class {
		parse(sql: string) {
			return {
				tableList: ['select::null::sales'],
				ast: { sql, with: null },
			};
		}
	},
}));

vi.mock('../../src/utils/citation', () => ({
	extractTables: (tableList: string[]) => tableList.map((entry) => ({ name: entry.split('::').pop() ?? entry })),
	buildColumnLineage: (column: string) => ({ name: column, source_name: '', sources: [] }),
}));

import { getCitationEvidence } from '../../src/queries/citation.queries';

const sqlPart = (toolCallId: string, createdAt: Date) => ({
	toolCallId,
	toolName: 'execute_sql',
	toolInput: { sql_query: 'SELECT month, total FROM sales', database_id: 'warehouse' },
	toolOutput: {
		id: 'query_a',
		data: [{ month: 'Jan', total: 10 }],
		columns: ['month', 'total'],
		row_count: 1,
	},
	createdAt,
});

describe('getCitationEvidence', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('returns the immutable pinned part with execution time and data range', async () => {
		const executedAt = new Date(1_700_000_000_000);
		mocks.getPinnedQueryPartByToolCallId.mockResolvedValue(sqlPart('call_1', executedAt));

		const evidence = await getCitationEvidence('query_a', 'total', 'call_1');

		expect(mocks.getPinnedQueryPartByToolCallId).toHaveBeenCalledWith('call_1');
		expect(mocks.getLatestExecuteSqlByQueryId).not.toHaveBeenCalled();
		expect(evidence.status).toBe('available');
		expect(evidence.tool_call_id).toBe('call_1');
		expect(evidence.executed_at).toBe(1_700_000_000_000);
		expect(evidence.row_count).toBe(1);
		expect(evidence.columns).toEqual(['month', 'total']);
		expect(evidence.sql_query).toBe('SELECT month, total FROM sales');
		expect(evidence.database_id).toBe('warehouse');
	});

	it('invalidates when the pinned part was cleaned up instead of reading a newer result', async () => {
		mocks.getPinnedQueryPartByToolCallId.mockResolvedValue(null);

		const evidence = await getCitationEvidence('query_a', 'total', 'call_gone');

		expect(evidence.status).toBe('invalidated');
		expect(evidence.tool_call_id).toBe('call_gone');
		expect(evidence.sql_query).toBe('');
		expect(mocks.getLatestExecuteSqlByQueryId).not.toHaveBeenCalled();
	});

	it('falls back to the latest part only for legacy citations without a pin', async () => {
		mocks.getLatestExecuteSqlByQueryId.mockResolvedValue(sqlPart('call_latest', new Date(1_700_000_000_000)));

		const evidence = await getCitationEvidence('query_a', 'total');

		expect(mocks.getPinnedQueryPartByToolCallId).not.toHaveBeenCalled();
		expect(mocks.getLatestExecuteSqlByQueryId).toHaveBeenCalledWith('query_a');
		expect(evidence.status).toBe('available');
		expect(evidence.tool_call_id).toBe('call_latest');
	});

	it('invalidates a legacy citation whose query id disappeared entirely', async () => {
		mocks.getLatestExecuteSqlByQueryId.mockResolvedValue(null);

		const evidence = await getCitationEvidence('query_gone', 'total');
		expect(evidence.status).toBe('invalidated');
	});
});
