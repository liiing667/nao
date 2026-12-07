import { parseCitationEvidenceRefs, pinCitationTags } from '@nao/shared';

import { getLatestToolCallIdsByQueryIdsInChat } from '../queries/execute-sql.queries';
import type { UIMessage, UIMessagePart } from '../types/chat';

/**
 * Binds every `<citation-number>` in an assistant message to the immutable query result that was
 * current when the answer was produced, by adding the producing tool call id as `tool-call-id`.
 *
 * Query ids can be re-run in place (same id, new rows/SQL); without the pin a later re-run would
 * make old answers silently cite the new result. The pin resolves through the exact message part.
 * Tags whose query id cannot be resolved keep their historical latest-result behavior.
 */
export async function pinMessageCitations(chatId: string, message: UIMessage): Promise<UIMessage> {
	const refs = message.parts.flatMap((part) => (isTextPart(part) ? parseCitationEvidenceRefs(part.text) : []));
	if (refs.length === 0) {
		return message;
	}

	const queryIds = new Set(refs.filter((ref) => !ref.toolCallId).map((ref) => ref.queryId));
	if (queryIds.size === 0) {
		return message;
	}

	const toolCallIdsByQuery = await getLatestToolCallIdsByQueryIdsInChat(chatId, queryIds);
	if (Object.keys(toolCallIdsByQuery).length === 0) {
		return message;
	}

	let changed = false;
	const parts = message.parts.map((part): UIMessagePart => {
		if (!isTextPart(part)) {
			return part;
		}
		const pinnedText = pinCitationTags(part.text, (ref) => toolCallIdsByQuery[ref.queryId]);
		if (pinnedText === part.text) {
			return part;
		}
		changed = true;
		return { ...part, text: pinnedText };
	});

	return changed ? { ...message, parts } : message;
}

/** Pins citations across every assistant message of the batch (e.g. sub-agent turns saved together). */
export async function pinChatMessagesCitations(chatId: string, messages: UIMessage[]): Promise<UIMessage[]> {
	const pinned: UIMessage[] = [];
	for (const message of messages) {
		pinned.push(await pinMessageCitations(chatId, message));
	}
	return pinned;
}

function isTextPart(part: UIMessagePart): part is Extract<UIMessagePart, { type: 'text' }> {
	return part.type === 'text' && typeof (part as { text?: unknown }).text === 'string';
}
