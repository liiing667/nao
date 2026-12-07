import { describe, it, expect, vi } from 'vitest';
import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { createForkedChat } from '../../src/queries/chat.queries';
import { buildQueryDataMessages } from '../../src/utils/chat-message-story';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

const QUERY_ID = 'query_revenue';
const ROWS = { data: [{ month: 'Jan' }], columns: ['month'] };
const QUERY_SQL = 'select * from sales';

describe('seed2 probe', () => {
	it('seeds two chat stories like transfer test', async () => {
		for (const id of ['owner', 'leaver', 'recipient', 'admin', 'viewer']) {
			await db.insert(s.user).values({ id, name: id, email: `${id}@e.com` });
		}
		await db.insert(s.project).values({ id: 'p', name: 'p', type: 'local', path: '/tmp/p' });
		for (const [userId, role] of [
			['owner', 'user'],
			['leaver', 'user'],
			['recipient', 'user'],
			['admin', 'admin'],
			['viewer', 'viewer'],
		] as const) {
			await db.insert(s.projectMember).values({ projectId: 'p', userId, role });
		}
		for (const [userId, storyId] of [
			['owner', 's1'],
			['leaver', 's2'],
		] as const) {
			const chat = await createForkedChat(
				{ projectId: 'p', userId, title: 't' },
				buildQueryDataMessages({ [QUERY_ID]: ROWS }, { [QUERY_ID]: { sqlQuery: QUERY_SQL } }),
			);
			await db.insert(s.story).values({ id: storyId, chatId: chat.id, slug: 'revenue', title: 'Revenue', isLive: true });
			await db
				.insert(s.storyVersion)
				.values({ storyId, version: 1, code: '# x', action: 'create', source: 'assistant' });
		}
		expect(await db.select().from(s.story)).toHaveLength(2);
	}, 30000);
});
