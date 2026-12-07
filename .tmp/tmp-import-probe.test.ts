import { describe, it, expect, vi } from 'vitest';
vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

import '../../src/env';
import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { createForkedChat, deleteChat } from '../../src/queries/chat.queries';
import { getSharedStoryInfo, getStoryShareRole } from '../../src/queries/shared-story.queries';
import { listStoryQueries } from '../../src/queries/story-query.queries';
import { notifyStoryTransfer } from '../../src/services/notification.service';
import { acquireStoryEditLock, releaseStoryEditLock } from '../../src/services/story-edit-lock.service';
import type { ShareActor } from '../../src/services/story-share-settings.service';
import { StoryTransferError, transferAllStoriesOfUser, transferStory } from '../../src/services/story-transfer.service';
import { hasTableAccessOf, MISSING_TABLE_ACCESS_MESSAGE } from '../../src/services/user-group-context-access.service';
import { buildQueryDataMessages } from '../../src/utils/chat-message-story';

describe('import probe', () => {
	it('static imports resolve', () => {
		expect(typeof transferStory).toBe('function');
	}, 10000);
});
