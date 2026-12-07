import { afterAll, describe, expect, it, vi } from 'vitest';
import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { createForkedChat } from '../../src/queries/chat.queries';
import { getStoryById } from '../../src/queries/story.queries';
import { transferStory } from '../../src/services/story-transfer.service';
import { buildQueryDataMessages } from '../../src/utils/chat-message-story';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});
vi.mock('../../src/services/notification.service', () => ({ notifyStoryTransfer: vi.fn(async () => undefined) }));
vi.mock('../../src/services/project-sharing.service', () => ({
	assertCanShareToProject: vi.fn(),
	assertCanShareWith: vi.fn(),
	listShareableMembers: () => [{ id: 'recipient', name: 'r', email: 'r@e.com' }],
}));
vi.mock('../../src/services/shareable-user-groups.service', () => ({ assertShareableUserGroupIds: vi.fn() }));
vi.mock('../../src/services/user-group-context-access.service', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/services/user-group-context-access.service')>()),
	hasTableAccessOf: vi.fn(async () => true),
}));

describe('full transfer probe', () => {
	afterAll(() => db.$client.close());
	it('transfers and exits', async () => {
		await db.insert(s.user).values([
			{ id: 'owner', name: 'o', email: 'o@e.com' },
			{ id: 'recipient', name: 'r', email: 'r@e.com' },
		]);
		await db.insert(s.project).values({ id: 'p', name: 'p', type: 'local', path: '/tmp/p' });
		await db.insert(s.projectMember).values([
			{ projectId: 'p', userId: 'owner', role: 'user' },
			{ projectId: 'p', userId: 'recipient', role: 'user' },
		]);
		const chat = await createForkedChat(
			{ projectId: 'p', userId: 'owner', title: 't' },
			buildQueryDataMessages({ query_a: { data: [], columns: [] } }, { query_a: { sqlQuery: 'SELECT 1' } }),
		);
		await db.insert(s.story).values({ id: 'story-1', chatId: chat.id, slug: 'revenue', title: 'Revenue', isLive: true });
		await db
			.insert(s.storyVersion)
			.values({ storyId: 'story-1', version: 1, code: '# x', action: 'create', source: 'assistant' });
		await transferStory('story-1', 'recipient', { id: 'owner', name: 'o', role: 'user', projectId: 'p' });
		expect((await getStoryById('story-1'))?.userId).toBe('recipient');
	}, 20000);
});
