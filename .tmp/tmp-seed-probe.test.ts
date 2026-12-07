import { describe, it, expect, vi } from 'vitest';
import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

describe('seed probe', () => {
	it('inserts a user and project', async () => {
		await db.insert(s.user).values({ id: 'u', name: 'u', email: 'u@e.com' });
		await db.insert(s.project).values({ id: 'p', name: 'p', type: 'local', path: '/tmp/p' });
		expect(await db.select().from(s.project)).toHaveLength(1);
	}, 10000);
});
