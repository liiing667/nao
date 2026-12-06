import { and, asc, desc, eq } from 'drizzle-orm';

import s, {
	type DBModelFailoverAttempt,
	type DBModelFailoverRun,
	type NewModelFailoverAttempt,
	type NewModelFailoverRun,
} from '../db/abstractSchema';
import { db } from '../db/db';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export async function createModelFailoverRun(input: NewModelFailoverRun): Promise<DBModelFailoverRun> {
	const [row] = await db.insert(s.modelFailoverRun).values(input).returning().execute();
	return row;
}

export async function createModelFailoverAttempt(input: NewModelFailoverAttempt): Promise<DBModelFailoverAttempt> {
	const [row] = await db.insert(s.modelFailoverAttempt).values(input).returning().execute();
	return row;
}

export async function updateModelFailoverRun(
	id: string,
	patch: Partial<NewModelFailoverRun>,
): Promise<DBModelFailoverRun | null> {
	const [row] = await db
		.update(s.modelFailoverRun)
		.set(patch)
		.where(eq(s.modelFailoverRun.id, id))
		.returning()
		.execute();
	return row ?? null;
}

export async function updateModelFailoverAttempt(
	id: string,
	patch: Partial<NewModelFailoverAttempt>,
): Promise<DBModelFailoverAttempt | null> {
	const [row] = await db
		.update(s.modelFailoverAttempt)
		.set(patch)
		.where(eq(s.modelFailoverAttempt.id, id))
		.returning()
		.execute();
	return row ?? null;
}

export async function getModelFailoverRunById(id: string): Promise<DBModelFailoverRun | null> {
	const [row] = await db.select().from(s.modelFailoverRun).where(eq(s.modelFailoverRun.id, id)).execute();
	return row ?? null;
}

export async function getModelFailoverAttemptById(id: string): Promise<DBModelFailoverAttempt | null> {
	const [row] = await db.select().from(s.modelFailoverAttempt).where(eq(s.modelFailoverAttempt.id, id)).execute();
	return row ?? null;
}

export async function getLatestModelFailoverRunByChat(chatId: string): Promise<DBModelFailoverRun | null> {
	const [row] = await db
		.select()
		.from(s.modelFailoverRun)
		.where(eq(s.modelFailoverRun.chatId, chatId))
		.orderBy(desc(s.modelFailoverRun.createdAt))
		.limit(1)
		.execute();
	return row ?? null;
}

export async function listModelFailoverRuns(
	projectId: string,
	options: { chatId?: string; limit?: number } = {},
): Promise<DBModelFailoverRun[]> {
	const limit = normalizeLimit(options.limit);
	return db
		.select()
		.from(s.modelFailoverRun)
		.where(
			and(
				eq(s.modelFailoverRun.projectId, projectId),
				options.chatId ? eq(s.modelFailoverRun.chatId, options.chatId) : undefined,
			),
		)
		.orderBy(desc(s.modelFailoverRun.createdAt))
		.limit(limit)
		.execute();
}

export async function listModelFailoverAttemptsByRun(runId: string): Promise<DBModelFailoverAttempt[]> {
	return db
		.select()
		.from(s.modelFailoverAttempt)
		.where(eq(s.modelFailoverAttempt.runId, runId))
		.orderBy(asc(s.modelFailoverAttempt.sequence))
		.execute();
}

export async function listRecentModelFailoverAttempts(
	projectId: string,
	limit = DEFAULT_LIMIT,
): Promise<DBModelFailoverAttempt[]> {
	return db
		.select()
		.from(s.modelFailoverAttempt)
		.where(eq(s.modelFailoverAttempt.projectId, projectId))
		.orderBy(desc(s.modelFailoverAttempt.createdAt))
		.limit(normalizeLimit(limit))
		.execute();
}

function normalizeLimit(limit: number | undefined): number {
	if (!limit || !Number.isFinite(limit)) {
		return DEFAULT_LIMIT;
	}
	return Math.min(Math.max(Math.floor(limit), 1), MAX_LIMIT);
}
