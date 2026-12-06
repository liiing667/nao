import '../../src/env';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import s from '../../src/db/abstractSchema';
import { db } from '../../src/db/db';
import {
	getIsMemoryEnabledForUserAndProject,
	getUserMemories,
	getUserMemoriesValidAt,
	revokeUserMemory,
	supersedeUserMemory,
	upsertAndSupersedeMemories,
} from '../../src/queries/memory';

vi.mock('../../src/db/db', async () => {
	const { createInMemoryDbWithInlineTransactions } = await import('../helpers/in-memory-db');
	return { db: createInMemoryDbWithInlineTransactions() };
});

const USER_ID = 'memory-user';
const OTHER_USER_ID = 'memory-other-user';
const PROJECT_ID = 'memory-project';
const OTHER_PROJECT_ID = 'memory-other-project';
const CHAT_ID = 'memory-chat';

const insertMemory = (memory: Partial<typeof s.memories.$inferInsert> & { id: string; content: string }) =>
	db
		.insert(s.memories)
		.values({ userId: USER_ID, projectId: PROJECT_ID, category: 'global_rule', ...memory })
		.execute();

const memoryById = (id: string) =>
	db.select().from(s.memories).where(eq(s.memories.id, id)).execute().then((rows) => rows[0]);

afterAll(() => {
	db.$client.close();
});

beforeAll(async () => {
	await db.insert(s.user).values({ id: USER_ID, name: 'User', email: 'memory@example.com' });
	await db.insert(s.user).values({ id: OTHER_USER_ID, name: 'Other', email: 'other@example.com' });
	await db.insert(s.project).values({ id: PROJECT_ID, name: 'Orders', type: 'local', path: '/tmp' });
	await db.insert(s.project).values({ id: OTHER_PROJECT_ID, name: 'Billing', type: 'local', path: '/tmp' });
	await db.insert(s.chat).values({ id: CHAT_ID, userId: USER_ID, projectId: PROJECT_ID, title: 'Metrics' });
});

beforeEach(async () => {
	await db.delete(s.memories).execute();
});

describe('getUserMemories', () => {
	it('recalls only active memories of the user in the project', async () => {
		await insertMemory({ id: 'active', content: 'Gross margin excludes refunds.' });
		await insertMemory({ id: 'superseded', content: 'Old definition.', supersededBy: 'active' });
		await insertMemory({ id: 'revoked', content: 'Revoked definition.', revokedAt: new Date() });
		await insertMemory({ id: 'other-project', content: 'Other project.', projectId: OTHER_PROJECT_ID });
		await insertMemory({ id: 'other-user', content: 'Other user.', userId: OTHER_USER_ID });

		const memories = await getUserMemories(USER_ID, PROJECT_ID);

		expect(memories.map((m) => m.id)).toEqual(['active']);
	});

	it('keeps cross-chat memories but excludes the ones from the current chat', async () => {
		await insertMemory({ id: 'from-chat', content: 'From this chat.', chatId: CHAT_ID });
		await insertMemory({ id: 'from-settings', content: 'From settings.', chatId: null });

		const memories = await getUserMemories(USER_ID, PROJECT_ID, CHAT_ID);

		expect(memories.map((m) => m.id)).toEqual(['from-settings']);
	});
});

describe('upsertAndSupersedeMemories', () => {
	it('links the supersession chain and ends the old memory validity', async () => {
		await insertMemory({ id: 'old', content: 'Old definition.' });

		await upsertAndSupersedeMemories([
			{
				userId: USER_ID,
				projectId: PROJECT_ID,
				chatId: CHAT_ID,
				category: 'global_rule',
				content: 'New definition.',
				supersedesId: 'old',
			},
		]);

		const recalled = await getUserMemories(USER_ID, PROJECT_ID);
		expect(recalled.map((m) => m.content)).toEqual(['New definition.']);

		const old = await memoryById('old');
		expect(old.supersededBy).toBe(recalled[0].id);
		expect(old.supersededAt).not.toBeNull();
	});
});

describe('supersedeUserMemory', () => {
	it('replaces the memory through the chain so the correction is recalled and the old basis kept', async () => {
		await insertMemory({ id: 'old', content: 'Old definition.', category: 'personal_fact' });

		const created = await supersedeUserMemory(USER_ID, PROJECT_ID, 'old', 'Corrected definition.');

		expect(created?.content).toBe('Corrected definition.');
		expect(created?.category).toBe('personal_fact');
		expect(created?.projectId).toBe(PROJECT_ID);

		const recalled = await getUserMemories(USER_ID, PROJECT_ID);
		expect(recalled.map((m) => m.id)).toEqual([created?.id]);

		const old = await memoryById('old');
		expect(old.content).toBe('Old definition.');
		expect(old.supersededBy).toBe(created?.id);
		expect(old.supersededAt).not.toBeNull();
	});

	it.each([
		{ label: 'unknown memory', memoryId: 'missing', userId: USER_ID, projectId: PROJECT_ID },
		{ label: 'memory of another user', memoryId: 'old', userId: OTHER_USER_ID, projectId: PROJECT_ID },
		{ label: 'memory of another project', memoryId: 'old', userId: USER_ID, projectId: OTHER_PROJECT_ID },
	])('returns null for $label', async ({ memoryId, userId, projectId }) => {
		await insertMemory({ id: 'old', content: 'Old definition.' });

		await expect(supersedeUserMemory(userId, projectId, memoryId, 'Corrected.')).resolves.toBeNull();
	});
});

describe('revokeUserMemory', () => {
	it('withdraws the memory from recall immediately while keeping the row', async () => {
		await insertMemory({ id: 'old', content: 'Old definition.' });

		const revoked = await revokeUserMemory(USER_ID, PROJECT_ID, 'old');

		expect(revoked?.revokedAt).not.toBeNull();
		await expect(getUserMemories(USER_ID, PROJECT_ID)).resolves.toEqual([]);
		await expect(memoryById('old')).resolves.toMatchObject({ content: 'Old definition.' });
	});

	it.each([
		{ label: 'already revoked', memory: { revokedAt: new Date() } },
		{ label: 'in another project', memory: { projectId: OTHER_PROJECT_ID } },
	])('returns null when the memory is $label', async ({ memory }) => {
		await insertMemory({ id: 'old', content: 'Old definition.', ...memory });

		await expect(revokeUserMemory(USER_ID, PROJECT_ID, 'old')).resolves.toBeNull();
	});
});

describe('getUserMemoriesValidAt', () => {
	it('reconstructs the memories a past answer was based on', async () => {
		const t0 = new Date('2026-01-01T00:00:00Z');
		const t1 = new Date('2026-01-02T00:00:00Z');
		const t2 = new Date('2026-01-03T00:00:00Z');
		const t3 = new Date('2026-01-04T00:00:00Z');
		const t4 = new Date('2026-01-05T00:00:00Z');
		await insertMemory({
			id: 'old',
			content: 'Old definition.',
			createdAt: t0,
			supersededBy: 'new',
			supersededAt: t2,
		});
		await insertMemory({ id: 'new', content: 'New definition.', createdAt: t2, revokedAt: t4 });

		const atT1 = await getUserMemoriesValidAt(USER_ID, PROJECT_ID, t1);
		expect(atT1.map((m) => m.id)).toEqual(['old']);

		const atT3 = await getUserMemoriesValidAt(USER_ID, PROJECT_ID, t3);
		expect(atT3.map((m) => m.id)).toEqual(['new']);

		const afterRevoke = await getUserMemoriesValidAt(USER_ID, PROJECT_ID, new Date('2026-01-06T00:00:00Z'));
		expect(afterRevoke).toEqual([]);
	});
});

describe('getIsMemoryEnabledForUserAndProject', () => {
	it.each([
		{ label: 'both enabled', userEnabled: true, projectEnabled: true, expected: true },
		{ label: 'user disabled', userEnabled: false, projectEnabled: true, expected: false },
		{ label: 'project disabled', userEnabled: true, projectEnabled: false, expected: false },
	])('returns $expected when $label', async ({ userEnabled, projectEnabled, expected }) => {
		await db.update(s.user).set({ memoryEnabled: userEnabled }).where(eq(s.user.id, USER_ID)).execute();
		await db
			.update(s.project)
			.set({ agentSettings: { memoryEnabled: projectEnabled } })
			.where(eq(s.project.id, PROJECT_ID))
			.execute();

		await expect(getIsMemoryEnabledForUserAndProject(USER_ID, PROJECT_ID)).resolves.toBe(expected);

		await db.update(s.user).set({ memoryEnabled: true }).where(eq(s.user.id, USER_ID)).execute();
		await db.update(s.project).set({ agentSettings: null }).where(eq(s.project.id, PROJECT_ID)).execute();
	});
});
