import { and, desc, eq, gt, isNull, lte, ne, or } from 'drizzle-orm';

import s, { DBMemory, DBNewMemory } from '../db/abstractSchema';
import { db } from '../db/db';
import { conflictUpdateSet, takeFirstOrThrow } from '../utils/queries';

/** Active memories for a user in a project: not superseded, not revoked. */
export const getUserMemories = async (
	userId: string,
	projectId: string,
	excludeChatId?: string,
): Promise<DBMemory[]> => {
	const memories = await db
		.select({
			id: s.memories.id,
			userId: s.memories.userId,
			projectId: s.memories.projectId,
			chatId: s.memories.chatId,
			content: s.memories.content,
			category: s.memories.category,
			supersededBy: s.memories.supersededBy,
			supersededAt: s.memories.supersededAt,
			revokedAt: s.memories.revokedAt,
			createdAt: s.memories.createdAt,
			updatedAt: s.memories.updatedAt,
		})
		.from(s.memories)
		.where(
			and(
				eq(s.memories.userId, userId),
				eq(s.memories.projectId, projectId),
				isNull(s.memories.supersededBy),
				isNull(s.memories.revokedAt),
				excludeChatId ? or(ne(s.memories.chatId, excludeChatId), isNull(s.memories.chatId)) : undefined,
			),
		)
		.orderBy(desc(s.memories.createdAt))
		.execute();

	return memories;
};

/** Memories that were valid at a given time, so past answers stay explainable from the supersession chain. */
export const getUserMemoriesValidAt = async (
	userId: string,
	projectId: string,
	validAt: Date,
): Promise<DBMemory[]> => {
	return db
		.select()
		.from(s.memories)
		.where(
			and(
				eq(s.memories.userId, userId),
				eq(s.memories.projectId, projectId),
				lte(s.memories.createdAt, validAt),
				or(isNull(s.memories.supersededAt), gt(s.memories.supersededAt, validAt)),
				or(isNull(s.memories.revokedAt), gt(s.memories.revokedAt, validAt)),
			),
		)
		.orderBy(desc(s.memories.createdAt))
		.execute();
};

export const getIsMemoryEnabledForUserAndProject = async (userId: string, projectId: string): Promise<boolean> => {
	const [settings] = await db
		.select({
			userEnabled: s.user.memoryEnabled,
			projectAgentSettings: s.project.agentSettings,
		})
		.from(s.user)
		.innerJoin(s.project, eq(s.project.id, projectId))
		.where(eq(s.user.id, userId))
		.execute();

	if (!settings) {
		return false;
	}

	const projectEnabled = settings.projectAgentSettings?.memoryEnabled ?? true;
	return settings.userEnabled && projectEnabled;
};

export const upsertAndSupersedeMemories = async (
	memories: (DBNewMemory & { supersedesId?: string | null })[],
): Promise<void> => {
	await db.transaction(async (t) => {
		const promises = memories.map(async (m) => {
			const { id: newMemoryId } = await takeFirstOrThrow(
				t
					.insert(s.memories)
					.values(m)
					.onConflictDoUpdate({
						target: s.memories.id,
						set: conflictUpdateSet(s.memories, ['content', 'category']),
					})
					.returning({ id: s.memories.id })
					.execute(),
			);

			if (m.supersedesId) {
				await t
					.update(s.memories)
					.set({ supersededBy: newMemoryId, supersededAt: new Date() })
					.where(eq(s.memories.id, m.supersedesId))
					.execute();
			}
		});

		await Promise.all(promises);
	});
};

/** Edits a memory by appending to the supersession chain: the old row stays as the historical basis. */
export const supersedeUserMemory = async (
	userId: string,
	projectId: string,
	memoryId: string,
	content: string,
): Promise<DBMemory | null> => {
	return db.transaction(async (t) => {
		const [previous] = await t
			.select()
			.from(s.memories)
			.where(
				and(
					eq(s.memories.id, memoryId),
					eq(s.memories.userId, userId),
					eq(s.memories.projectId, projectId),
					isNull(s.memories.supersededBy),
					isNull(s.memories.revokedAt),
				),
			)
			.execute();
		if (!previous) {
			return null;
		}

		const [created] = await t
			.insert(s.memories)
			.values({
				userId: previous.userId,
				projectId: previous.projectId,
				chatId: previous.chatId,
				category: previous.category,
				content,
			})
			.returning()
			.execute();

		await t
			.update(s.memories)
			.set({ supersededBy: created.id, supersededAt: new Date() })
			.where(eq(s.memories.id, previous.id))
			.execute();

		return created;
	});
};

/** Withdraws a memory: it leaves every prompt immediately but the row stays for historical explanation. */
export const revokeUserMemory = async (
	userId: string,
	projectId: string,
	memoryId: string,
): Promise<DBMemory | null> => {
	const [revoked] = await db
		.update(s.memories)
		.set({ revokedAt: new Date() })
		.where(
			and(
				eq(s.memories.id, memoryId),
				eq(s.memories.userId, userId),
				eq(s.memories.projectId, projectId),
				isNull(s.memories.revokedAt),
			),
		)
		.returning()
		.execute();
	return revoked ?? null;
};
