import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../../tests/helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

describe('hang probe', () => {
	it('loads db then transfer service', async () => {
		const { db } = await import('../../src/db/db');
		expect(db).toBeTruthy();
		const mod = await import('../../src/services/story-transfer.service');
		expect(typeof mod.transferStory).toBe('function');
	}, 15000);
});
