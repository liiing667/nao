/**
 * A citation references an immutable snapshot of a query result, not the query id's current state.
 * `toolCallId` pins the exact `execute_sql` / `execute_semantic_query` tool part that produced the
 * answer's evidence; `queryId` is kept for display and legacy tags without a pin.
 */
export type CitationEvidenceRef = {
	queryId: string;
	column: string;
	/** Tool call id of the query part whose result was current when the answer was written. */
	toolCallId?: string;
};

export type CitationEvidenceStatus = 'available' | 'invalidated';

/**
 * The evidence a pinned citation is bound to. When the pinned tool part can no longer be resolved
 * (its message was cleaned up, or the part was removed), `status` is `invalidated` and the UI must
 * say so explicitly instead of silently showing a newer result.
 */
export type CitationEvidence = {
	status: CitationEvidenceStatus;
	queryId: string;
	column: string;
	toolCallId?: string;
	sql_query: string;
	database_id: string;
	tables: Array<{ name: string }>;
	column_lineage: import('./citation').ColumnLineageNode;
	/** SQL execution timestamp of the pinned query part (epoch milliseconds). */
	executedAt?: number;
	/** Number of rows the pinned result held. */
	rowCount?: number;
	/** Columns of the pinned result, i.e. the data range the answer saw. */
	columns?: string[];
};

export const CITATION_TAG_PATTERN = /<citation-number\b([^>]*)>([\s\S]*?)<\/citation-number>/g;

const TOOL_CALL_ATTR_PATTERN = /\btool-call-id\s*=\s*("|')([^"']*)\1/;
const ID_ATTR_PATTERN = /\bid\s*=\s*("|')([^"']*)\1/;
const COLUMN_ATTR_PATTERN = /\bcolumn\s*=\s*("|')([^"']*)\1/;

function readAttr(attrs: string, pattern: RegExp): string | undefined {
	const match = attrs.match(pattern);
	return match?.[2];
}

/** Reads every citation tag in an assistant message, preserving order. */
export function parseCitationEvidenceRefs(text: string): CitationEvidenceRef[] {
	const refs: CitationEvidenceRef[] = [];
	const pattern = new RegExp(CITATION_TAG_PATTERN.source, 'g');
	for (const match of text.matchAll(pattern)) {
		const attrs = match[1] ?? '';
		const queryId = readAttr(attrs, ID_ATTR_PATTERN);
		const column = readAttr(attrs, COLUMN_ATTR_PATTERN);
		if (!queryId || !column) {
			continue;
		}
		const toolCallId = readAttr(attrs, TOOL_CALL_ATTR_PATTERN);
		refs.push({ queryId, column, ...(toolCallId ? { toolCallId } : {}) });
	}
	return refs;
}

/**
 * Rewrites citation tags so each one pins the tool call id of the query part that was current
 * when the answer was written. Tags that already carry a pin, or whose query id cannot be mapped
 * to a current part, are left untouched so they fall back to the latest-result lookup.
 */
export function pinCitationTags(
	text: string,
	resolveToolCallId: (ref: CitationEvidenceRef) => string | undefined,
): string {
	return text.replace(new RegExp(CITATION_TAG_PATTERN.source, 'g'), (tag, attrs: string, body: string) => {
		const queryId = readAttr(attrs, ID_ATTR_PATTERN);
		const column = readAttr(attrs, COLUMN_ATTR_PATTERN);
		if (!queryId || !column || TOOL_CALL_ATTR_PATTERN.test(attrs)) {
			return tag;
		}
		const toolCallId = resolveToolCallId({ queryId, column });
		if (!toolCallId) {
			return tag;
		}
		return `<citation-number${attrs} tool-call-id="${toolCallId}">${body}</citation-number>`;
	});
}

/** True when the assistant text contains at least one citation tag with an immutable pin. */
export function hasPinnedCitation(text: string): boolean {
	return parseCitationEvidenceRefs(text).some((ref) => Boolean(ref.toolCallId));
}
