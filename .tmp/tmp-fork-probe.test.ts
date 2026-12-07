import { describe, it, expect, vi } from 'vitest';
import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import { createForkedChat } from '../../src/queries/chat.queries';
import { buildQueryDataMessages } from '../../src/utils/chat-message-story';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

describe('fork probe', () => {
	it('creates a forked chat', async () => {
		await db.insert(s.user).values({ id: 'u', name: 'u', email: 'u@e.com' });
		await db.insert(s.project).values({ id: 'p', name: 'p', type: 'local', path: '/tmp/p' });
		const chat = await createForkedChat(
			{ projectId: 'p', userId: 'u', title: 't' },
			buildQueryDataMessages({ query_a: { data: [], columns: [] } }, { query_a: { sqlQuery: 'SELECT 1' } }),
		);
		expect(chat.id).toBeTruthy();
	}, 15000);
});
