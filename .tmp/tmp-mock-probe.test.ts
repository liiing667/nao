import '../../src/env';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { createForkedChat, deleteChat } from '../../src/queries/chat.queries';
import { getSharedStoryInfo, getStoryShareRole } from '../../src/queries/shared-story.queries';
import { listStoryQueries } from '../../src/queries/story-query.queries';
import { notifyStoryTransfer } from '../../src/services/notification.service';
import { acquireStoryEditLock, releaseStoryEditLock } from '../../src/services/story-edit-lock.service';
import { StoryTransferError, transferStory } from '../../src/services/story-transfer.service';
import { hasTableAccessOf } from '../../src/services/user-group-context-access.service';
import { buildQueryDataMessages } from '../../src/utils/chat-message-story';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});
vi.mock('../../src/services/activity', () => ({ logActivity: vi.fn() }));
vi.mock('../../src/services/notification.service', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/services/notification.service')>()),
	notifySharedItem: vi.fn(async () => undefined),
	notifyStoryTransfer: vi.fn(async () => undefined),
}));
vi.mock('../../src/services/project-sharing.service', async () => {
	const projectQueries = await import('../../src/queries/project.queries');
	return {
		assertCanShareToProject: vi.fn(),
		assertCanShareWith: vi.fn(),
		listShareableMembers: (projectId: string) => projectQueries.listUsersWithProjectAccess(projectId),
	};
});
vi.mock('../../src/services/shareable-user-groups.service', () => ({ assertShareableUserGroupIds: vi.fn() }));
vi.mock('../../src/services/user-group-context-access.service', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/services/user-group-context-access.service')>()),
	hasTableAccessOf: vi.fn(async () => true),
}));

describe('mock probe', () => {
	it('loads', () => {
		expect(typeof transferStory).toBe('function');
	}, 10000);
});
