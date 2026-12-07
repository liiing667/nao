import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getLatestToolCallIdsByQueryIdsInChat: vi.fn(),
}));

vi.mock('../../src/queries/execute-sql.queries', () => ({
	getLatestToolCallIdsByQueryIdsInChat: mocks.getLatestToolCallIdsByQueryIdsInChat,
}));

import { pinChatMessagesCitations, pinMessageCitations } from '../../src/services/citation-pin.service';
import type { UIMessage } from '../../src/types/chat';

const textMessage = (text: string): UIMessage =>
	({
		id: 'msg-1',
		role: 'assistant',
		parts: [{ type: 'text', text }],
	}) as unknown as UIMessage;

describe('pinMessageCitations', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('pins every citation tag to the tool call that produced the current query result', async () => {
		mocks.getLatestToolCallIdsByQueryIdsInChat.mockResolvedValue({
			query_a: 'call_a',
			query_b: 'call_b',
		});
		const message = textMessage(
			'<citation-number id="query_a" column="total">99</citation-number> and ' +
				'<citation-number id="query_b" column="count">4</citation-number>',
		);

		const pinned = await pinMessageCitations('chat-1', message);
		const text = pinned.parts[0] as { text: string };

		expect(mocks.getLatestToolCallIdsByQueryIdsInChat).toHaveBeenCalledWith(
			'chat-1',
			new Set(['query_a', 'query_b']),
		);
		expect(text.text).toContain('id="query_a" column="total" tool-call-id="call_a"');
		expect(text.text).toContain('id="query_b" column="count" tool-call-id="call_b"');
	});

	it('returns the same message instance when nothing can be pinned', async () => {
		mocks.getLatestToolCallIdsByQueryIdsInChat.mockResolvedValue({});
		const message = textMessage('<citation-number id="query_a" column="total">99</citation-number>');

		const pinned = await pinMessageCitations('chat-1', message);
		expect(pinned).toBe(message);
	});

	it('never overwrites an existing pin, so an old answer keeps its original evidence', async () => {
		const message = textMessage(
			'<citation-number id="query_a" column="total" tool-call-id="call_original">99</citation-number>',
		);

		const pinned = await pinMessageCitations('chat-1', message);
		expect(mocks.getLatestToolCallIdsByQueryIdsInChat).not.toHaveBeenCalled();
		const text = pinned.parts[0] as { text: string };
		expect(text.text).toContain('tool-call-id="call_original"');
	});

	it('ignores messages without citation tags', async () => {
		const message = textMessage('A plain answer without evidence.');
		const pinned = await pinMessageCitations('chat-1', message);
		expect(pinned).toBe(message);
		expect(mocks.getLatestToolCallIdsByQueryIdsInChat).not.toHaveBeenCalled();
	});

	it('pins each message in a batch independently', async () => {
		mocks.getLatestToolCallIdsByQueryIdsInChat.mockResolvedValue({ query_a: 'call_a' });
		const messages = [
			textMessage('<citation-number id="query_a" column="total">1</citation-number>'),
			textMessage('plain'),
		];

		const pinned = await pinChatMessagesCitations('chat-1', messages);
		const firstText = pinned[0].parts[0] as { text: string };
		expect(firstText.text).toContain('tool-call-id="call_a"');
		expect(pinned[1]).toBe(messages[1]);
	});
});
