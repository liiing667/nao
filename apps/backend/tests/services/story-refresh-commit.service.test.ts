import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	transaction: vi.fn(),
	upsertStoryDataCache: vi.fn(),
	copyVersionFiles: vi.fn(),
	copyVersionBundle: vi.fn(),
	selectExecute: vi.fn(),
	insertExecute: vi.fn(),
}));

vi.mock('drizzle-orm', () => ({
	desc: (column: unknown) => column,
	eq: (column: unknown, value: unknown) => ({ column, value }),
}));

vi.mock('../../src/db/abstractSchema', () => ({
	default: new Proxy(
		{},
		{
			get: () => ({ table: true }),
		},
	),
}));

vi.mock('../../src/db/db', () => ({
	db: {
		transaction: mocks.transaction,
	},
}));

vi.mock('../../src/queries/story.queries', () => ({
	upsertStoryDataCacheByStoryId: mocks.upsertStoryDataCache,
}));

vi.mock('../../src/queries/story-file.queries', () => ({
	copyVersionFiles: mocks.copyVersionFiles,
	copyVersionBundle: mocks.copyVersionBundle,
}));

import { commitStoryRefresh } from '../../src/services/story-refresh-commit.service';

function createTransaction() {
	const selectChain = {
		from: vi.fn(() => selectChain),
		where: vi.fn(() => selectChain),
		orderBy: vi.fn(() => selectChain),
		limit: vi.fn(() => selectChain),
		execute: mocks.selectExecute,
	};
	const insertChain = {
		values: vi.fn(() => insertChain),
		returning: vi.fn(() => insertChain),
		execute: mocks.insertExecute,
	};
	const tx = {
		select: vi.fn(() => selectChain),
		insert: vi.fn(() => insertChain),
	};
	mocks.transaction.mockImplementation(async (run: (tx: typeof tx) => Promise<unknown>) => run(tx));
	return { tx, selectChain, insertChain };
}

describe('commitStoryRefresh', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.upsertStoryDataCache.mockResolvedValue(undefined);
		mocks.copyVersionFiles.mockResolvedValue([]);
		mocks.copyVersionBundle.mockResolvedValue(undefined);
		mocks.selectExecute.mockResolvedValue([{ version: 8 }]);
		mocks.insertExecute
			.mockResolvedValueOnce([
				{
					id: 'version-9',
					storyId: 'story-1',
					version: 9,
					code: '<chart query_id="query-1" />',
					origin: 'live_refresh',
					createdAt: new Date('2026-12-07T00:00:00.000Z'),
				},
			])
			.mockResolvedValueOnce([
				{
					id: 'commit-1',
					storyId: 'story-1',
					storyVersionId: 'version-9',
					parentVersionNumber: 8,
					versionNumber: 9,
					trigger: 'manual',
					actorUserId: 'user-1',
					activityId: 'activity-1',
					filterSnapshot: { region: 'east' },
					artifact: { queryData: {}, narratives: {} },
					artifactDigest: 'digest',
					queryCount: 1,
					createdAt: new Date('2026-12-07T00:00:01.000Z'),
				},
			]);
	});

	it('commits the version, complete cache artifact and filter snapshot in one transaction', async () => {
		const { tx, insertChain } = createTransaction();

		const result = await commitStoryRefresh({
			story: { id: 'story-1', chatId: 'chat-1' },
			baseVersion: { id: 'version-8', version: 8, code: '<chart query_id="query-1" />', format: 'classic' },
			artifact: {
				code: '<chart query_id="query-1" />',
				queryData: { 'query-1': { columns: ['region'], data: [{ region: 'east' }] } },
				narratives: { summary: 'East grew.' },
				querySources: {},
				queryCount: 1,
			},
			trigger: 'manual',
			actorUserId: 'user-1',
			activityId: 'activity-1',
			filterSnapshot: { region: 'east' },
		});

		expect(mocks.transaction).toHaveBeenCalledOnce();
		expect(tx.insert).toHaveBeenCalledTimes(2);
		const versionValues = insertChain.values.mock.calls[0][0];
		expect(versionValues).toMatchObject({
			storyId: 'story-1',
			version: 9,
			code: '<chart query_id="query-1" />',
			action: 'replace',
			source: 'user',
			origin: 'live_refresh',
			authorId: 'user-1',
			sourceChatId: 'chat-1',
		});
		expect(mocks.upsertStoryDataCache).toHaveBeenCalledWith(
			'story-1',
			{ 'query-1': { columns: ['region'], data: [{ region: 'east' }] } },
			{ summary: 'East grew.' },
			{},
			tx,
		);
		const commitValues = insertChain.values.mock.calls[1][0];
		expect(commitValues).toMatchObject({
			storyVersionId: 'version-9',
			parentVersionNumber: 8,
			versionNumber: 9,
			filterSnapshot: { region: 'east' },
			artifact: {
				queryData: { 'query-1': { columns: ['region'], data: [{ region: 'east' }] } },
				narratives: { summary: 'East grew.' },
			},
			queryCount: 1,
		});
		expect(result.commit).toMatchObject({
			id: 'commit-1',
			versionNumber: 9,
			parentVersionNumber: 8,
			filterSnapshot: { region: 'east' },
			committedAt: '2026-12-07T00:00:01.000Z',
		});
	});

	it('copies custom story files and bundle onto the refresh version', async () => {
		createTransaction();
		mocks.selectExecute.mockResolvedValueOnce([{ version: 4 }]);

		await commitStoryRefresh({
			story: { id: 'story--custom', chatId: null },
			baseVersion: { id: 'version-custom-base', version: 4, code: '', format: 'custom' },
			artifact: {
				code: '',
				queryData: {},
				narratives: {},
				querySources: {},
				queryCount: 0,
			},
			trigger: 'schedule',
		});

		expect(mocks.copyVersionFiles).toHaveBeenCalledWith('version-custom-base', 'version-9', expect.anything());
		expect(mocks.copyVersionBundle).toHaveBeenCalledWith('version-custom-base', 'version-9', expect.anything());
	});

	it('does not publish a commit when the complete cache write fails', async () => {
		createTransaction();
		mocks.upsertStoryDataCache.mockRejectedValue(new Error('cache disk full'));

		await expect(
			commitStoryRefresh({
				story: { id: 'story-1', chatId: 'chat-1' },
				baseVersion: { id: 'version-8', version: 8, code: 'code', format: 'classic' },
				artifact: { code: 'code', queryData: {}, narratives: {}, querySources: {}, queryCount: 0 },
				trigger: 'manual',
			}),
		).rejects.toThrow('cache disk full');
		expect(mocks.insertExecute).toHaveBeenCalledTimes(1);
	});

	it('does not publish over a manual version saved while the refresh was building', async () => {
		createTransaction();
		mocks.selectExecute.mockResolvedValueOnce([{ version: 9 }]);

		await expect(
			commitStoryRefresh({
				story: { id: 'story-1', chatId: 'chat-1' },
				baseVersion: { id: 'version-8', version: 8, code: 'code', format: 'classic' },
				artifact: { code: 'code', queryData: {}, narratives: {}, querySources: {}, queryCount: 0 },
				trigger: 'schedule',
			}),
		).rejects.toThrow('newer manual version');
		expect(mocks.insertExecute).not.toHaveBeenCalled();
		expect(mocks.upsertStoryDataCache).not.toHaveBeenCalled();
	});
});
