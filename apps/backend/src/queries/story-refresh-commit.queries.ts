import { eq, inArray } from 'drizzle-orm';

import s from '../db/abstractSchema';
import { db, type DBExecutor } from '../db/db';

export function getStoryRefreshCommitByVersionId(storyVersionId: string, executor: DBExecutor = db) {
	return executor
		.select()
		.from(s.storyRefreshCommit)
		.where(eq(s.storyRefreshCommit.storyVersionId, storyVersionId))
		.limit(1)
		.execute()
		.then((rows) => rows[0] ?? null);
}

export function listStoryRefreshCommitsByStoryId(storyId: string, executor: DBExecutor = db) {
	return executor.select().from(s.storyRefreshCommit).where(eq(s.storyRefreshCommit.storyId, storyId)).execute();
}

export function listStoryRefreshCommitsByVersionIds(storyVersionIds: string[], executor: DBExecutor = db) {
	if (storyVersionIds.length === 0) {
		return Promise.resolve([]);
	}
	return executor
		.select()
		.from(s.storyRefreshCommit)
		.where(inArray(s.storyRefreshCommit.storyVersionId, storyVersionIds))
		.execute();
}
