import { describe, expect, it } from 'vitest';

import { hasPinnedCitation, parseCitationEvidenceRefs, pinCitationTags } from '../src/citation-evidence';

const TAG = (queryId: string, column: string, value: string) =>
	`<citation-number id="${queryId}" column="${column}">${value}</citation-number>`;

describe('parseCitationEvidenceRefs', () => {
	it('reads query id and column from each tag', () => {
		const text = `Total ${TAG('query_a', 'total', '99')} and count ${TAG('query_b', 'n', '4')}.`;
		expect(parseCitationEvidenceRefs(text)).toEqual([
			{ queryId: 'query_a', column: 'total' },
			{ queryId: 'query_b', column: 'n' },
		]);
	});

	it('keeps an existing tool-call-id pin', () => {
		const text = '<citation-number id="query_a" column="total" tool-call-id="call_1">99</citation-number>';
		expect(parseCitationEvidenceRefs(text)).toEqual([
			{ queryId: 'query_a', column: 'total', toolCallId: 'call_1' },
		]);
	});

	it('ignores malformed tags without an id or column', () => {
		const text = '<citation-number column="total">99</citation-number> plain text';
		expect(parseCitationEvidenceRefs(text)).toEqual([]);
	});
});

describe('pinCitationTags', () => {
	it('adds the resolved tool call id without changing the rendered value', () => {
		const text = `Total ${TAG('query_a', 'total', '99')}.`;
		const pinned = pinCitationTags(text, () => 'call_42');
		expect(pinned).toBe(
			'Total <citation-number id="query_a" column="total" tool-call-id="call_42">99</citation-number>.',
		);
	});

	it('pins each query id independently', () => {
		const text = `${TAG('query_a', 'total', '1')} ${TAG('query_b', 'n', '2')}`;
		const toolCallIds: Record<string, string> = { query_a: 'call_a', query_b: 'call_b' };
		const pinned = pinCitationTags(text, (ref) => toolCallIds[ref.queryId]);
		expect(pinned).toContain('id="query_a" column="total" tool-call-id="call_a"');
		expect(pinned).toContain('id="query_b" column="n" tool-call-id="call_b"');
	});

	it('leaves a tag untouched when the query cannot be resolved', () => {
		const text = TAG('query_a', 'total', '99');
		expect(pinCitationTags(text, () => undefined)).toBe(text);
	});

	it('never overwrites an existing pin', () => {
		const text = '<citation-number id="query_a" column="total" tool-call-id="call_original">99</citation-number>';
		expect(pinCitationTags(text, () => 'call_new')).toBe(text);
	});

	it('supports single-quoted attributes', () => {
		const text = "<citation-number id='query_a' column='total'>99</citation-number>";
		const pinned = pinCitationTags(text, () => 'call_1');
		expect(pinned).toBe(
			"<citation-number id='query_a' column='total' tool-call-id=\"call_1\">99</citation-number>",
		);
	});
});

describe('hasPinnedCitation', () => {
	it('detects whether any tag carries a pin', () => {
		expect(hasPinnedCitation(TAG('query_a', 'total', '99'))).toBe(false);
		expect(hasPinnedCitation(pinCitationTags(TAG('query_a', 'total', '99'), () => 'call_1'))).toBe(true);
	});
});
