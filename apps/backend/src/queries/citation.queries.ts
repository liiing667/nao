import type { CitationPayload } from '@nao/shared';
import { Parser } from 'node-sql-parser';

import { buildColumnLineage, extractTables } from '../utils/citation';
import {
	getLatestExecuteSqlByQueryId,
	getPinnedQueryPartByToolCallId,
	type LatestExecuteSqlRow,
	type PinnedQueryPartRow,
} from './execute-sql.queries';

const parser = new Parser();

type CitationSource = {
	toolCallId: string;
	sqlQuery: string;
	databaseId: string;
	rowCount?: number;
	columns?: string[];
	executedAt?: Date;
};

export type CitationEvidenceResult = CitationPayload & {
	status: 'available' | 'invalidated';
	tool_call_id?: string;
	executed_at?: number;
	row_count?: number;
	columns?: string[];
};

/**
 * Resolves the evidence a citation bubble shows.
 *
 * A `toolCallId` pin binds the citation to the exact query part that was current when the answer
 * was written. If that part was cleaned up, the citation is reported as invalidated instead of
 * silently falling back to whatever the query id points at now. Legacy citations without a pin
 * keep the historical behavior and read the latest part for the query id.
 */
export async function getCitationEvidence(
	queryId: string,
	column: string,
	toolCallId?: string,
): Promise<CitationEvidenceResult> {
	if (toolCallId) {
		const pinned = await getPinnedQueryPartByToolCallId(toolCallId);
		if (!pinned) {
			return invalidatedEvidence(column, toolCallId);
		}
		return buildEvidence(pinned, column, 'available');
	}

	const latest = await getLatestExecuteSqlByQueryId(queryId);
	if (!latest) {
		return invalidatedEvidence(column);
	}
	return buildEvidence(latest, column, 'available');
}

function buildEvidence(
	part: PinnedQueryPartRow | LatestExecuteSqlRow,
	column: string,
	status: 'available' | 'invalidated',
): CitationEvidenceResult {
	const source: CitationSource = {
		toolCallId: part.toolCallId,
		sqlQuery: part.toolInput.sql_query,
		databaseId: part.toolInput.database_id ?? '',
		rowCount: part.toolOutput.row_count,
		columns: part.toolOutput.columns,
		...('createdAt' in part ? { executedAt: part.createdAt } : {}),
	};
	const payload = buildCitationPayload(source, column);
	return {
		...payload,
		status,
		tool_call_id: part.toolCallId,
		...(source.executedAt && { executed_at: source.executedAt.getTime() }),
		...(typeof source.rowCount === 'number' && { row_count: source.rowCount }),
		...(source.columns && { columns: source.columns }),
	};
}

function invalidatedEvidence(column: string, toolCallId?: string): CitationEvidenceResult {
	return {
		status: 'invalidated',
		column,
		...(toolCallId ? { tool_call_id: toolCallId } : {}),
		sql_query: '',
		database_id: '',
		tables: [],
		column_lineage: { name: column, source_name: '', sources: [] },
	};
}

function buildCitationPayload(source: CitationSource, column: string): CitationPayload {
	const sqlQuery = source.sqlQuery;

	try {
		const { tableList, ast } = parser.parse(sqlQuery);
		const tables = extractTables(tableList);
		const columnLineage = buildColumnLineage(column, ast, parser);

		return {
			sql_query: sqlQuery,
			database_id: source.databaseId,
			tables,
			column_lineage: columnLineage,
		};
	} catch (error) {
		console.error('Failed to parse SQL query:', error instanceof Error ? error.message : error);
		return {
			sql_query: sqlQuery,
			database_id: source.databaseId,
			tables: [],
			column_lineage: { name: column, source_name: '', sources: [] },
		};
	}
}
