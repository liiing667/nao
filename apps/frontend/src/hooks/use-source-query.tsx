import { useMemo, useRef } from 'react';
import type { executeSql } from '@nao/shared/tools';
import type { UIMessage } from '@nao/backend/chat';
import type { SourceQuery } from '@/lib/execute-sql-messages';
import { useAgentMessagesSelector } from '@/contexts/agent.provider';
import {
	areSourceQueriesEqual,
	findExecuteSqlByToolCallId,
	findLatestExecuteSqlInMessages,
	isPinnedSourceQueryStale,
} from '@/lib/execute-sql-messages';
import { useFullQueryOutput, useQueryRowsSource } from '@/hooks/use-query-rows';

const sourceQueriesByMessages = new WeakMap<UIMessage[], Map<string, SourceQuery | null>>();

/**
 * Captures the tool call id of the query result that was current when the calling chart/table first
 * rendered, and keeps it for the component's whole life. Re-runs of the same query id afterwards
 * produce a new tool call id, so the view stays bound to its original, immutable evidence.
 */
export function usePinnedToolCallId(queryId: string | undefined): string | undefined {
	const pinnedRef = useRef<string | undefined>(undefined);
	const currentToolCallId = useAgentMessagesSelector<string | undefined>((messages) =>
		queryId ? findCachedSourceQuery(messages, queryId)?.toolCallId : undefined,
	);
	if (!pinnedRef.current && currentToolCallId) {
		pinnedRef.current = currentToolCallId;
	}
	return pinnedRef.current;
}

/** `sourceData` holds every row of the result: it stays null while the rows a preview lacks are loading. */
export function useSourceQuery(
	queryId: string | undefined,
	pinnedToolCallId?: string,
): {
	sourceQuery: SourceQuery | null;
	sourceData: executeSql.Output | null;
	isLoadingRows: boolean;
	/** The pinned query part disappeared while the query id still exists (re-run/cleanup). */
	isInvalidated: boolean;
} {
	const sourceQuery = useAgentMessagesSelector<SourceQuery | null>((messages) => {
		if (!queryId) {
			return null;
		}
		if (pinnedToolCallId) {
			return findExecuteSqlByToolCallId(messages, pinnedToolCallId);
		}
		return findCachedSourceQuery(messages, queryId);
	}, areSourceQueriesEqual);
	const isInvalidated = useAgentMessagesSelector((messages) =>
		Boolean(queryId && pinnedToolCallId && isPinnedSourceQueryStale(messages, queryId, pinnedToolCallId)),
	);
	const rowsSource = useQueryRowsSource(sourceQuery?.toolCallId, sourceQuery?.output);
	const { output, isLoadingRows } = useFullQueryOutput(sourceQuery?.output ?? null, rowsSource);
	const sourceData = isLoadingRows ? null : output;

	return useMemo(
		() => ({ sourceQuery, sourceData, isLoadingRows, isInvalidated }),
		[sourceQuery, sourceData, isLoadingRows, isInvalidated],
	);
}

function findCachedSourceQuery(messages: UIMessage[], queryId: string): SourceQuery | null {
	let sourceQueries = sourceQueriesByMessages.get(messages);
	if (!sourceQueries) {
		sourceQueries = new Map();
		sourceQueriesByMessages.set(messages, sourceQueries);
	}

	if (sourceQueries.has(queryId)) {
		return sourceQueries.get(queryId) ?? null;
	}

	const sourceQuery = findLatestExecuteSqlInMessages(messages, queryId);
	sourceQueries.set(queryId, sourceQuery);
	return sourceQuery;
}
