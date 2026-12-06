import { createHash } from 'node:crypto';

import type { StoryFilterSelections } from '@nao/shared/sql-template';
import type { StoryRefreshCommit, StoryRefreshTrigger } from '@nao/shared/story-refresh';
import type { StoryFormat } from '@nao/shared/types';
import { TRPCError } from '@trpc/server';
import { desc, eq } from 'drizzle-orm';

import s, { type DBStoryVersion } from '../db/abstractSchema';
import { db } from '../db/db';
import * as storyFileQueries from '../queries/story-file.queries';
import * as storyRefreshCommitQueries from '../queries/story-refresh-commit.queries';
import * as storyQueries from '../queries/story.queries';
import type { StoryQuerySources } from '../types/story-cache';

export interface StoryRefreshArtifact {
	code: string;
	queryData: Record<string, { data: unknown[]; columns: string[] }>;
	narratives: Record<string, string>;
	querySources: StoryQuerySources;
	queryCount: number;
}

export interface CommitStoryRefreshInput {
	story: { id: string; chatId: string | null };
	baseVersion: Pick<DBStoryVersion, 'id' | 'version' | 'code'> & { format?: StoryFormat };
	artifact: StoryRefreshArtifact;
	trigger: StoryRefreshTrigger;
	actorUserId?: string | null;
	activityId?: string | null;
	filterSnapshot?: StoryFilterSelections;
}

export interface CommittedStoryRefresh {
	commit: StoryRefreshCommit;
	version: DBStoryVersion;
}

/**
 * Publishes a complete refresh as one versioned commit. The candidate rows, prose, source fingerprint and
 * filter snapshot are all written in the same transaction as the version that names them.
 */
export async function commitStoryRefresh(input: CommitStoryRefreshInput): Promise<CommittedStoryRefresh> {
	const filterSnapshot = input.filterSnapshot ?? {};
	const artifactDigest = hashArtifact(input.artifact, filterSnapshot);

	return db.transaction(async (tx) => {
		const [latestVersion] = await tx
			.select({ version: s.storyVersion.version })
			.from(s.storyVersion)
			.where(eq(s.storyVersion.storyId, input.story.id))
			.orderBy(desc(s.storyVersion.version))
			.limit(1)
			.execute();

		const parentVersionNumber = latestVersion?.version ?? input.baseVersion.version;
		if (parentVersionNumber !== input.baseVersion.version) {
			throw new TRPCError({
				code: 'CONFLICT',
				message:
					'A newer manual version was saved while this refresh was running. Refresh again to build on it.',
			});
		}
		const versionNumber = parentVersionNumber + 1;
		const isCustom = input.baseVersion.format === 'custom';

		const [version] = await tx
			.insert(s.storyVersion)
			.values({
				storyId: input.story.id,
				version: versionNumber,
				code: isCustom ? input.baseVersion.code : input.artifact.code,
				action: 'replace',
				source: input.actorUserId ? 'user' : 'assistant',
				origin: 'live_refresh',
				authorId: input.actorUserId ?? null,
				sourceChatId: input.story.chatId,
			})
			.returning()
			.execute();

		if (isCustom) {
			await storyFileQueries.copyVersionFiles(input.baseVersion.id, version.id, tx);
			await storyFileQueries.copyVersionBundle(input.baseVersion.id, version.id, tx);
		}

		await storyQueries.upsertStoryDataCacheByStoryId(
			input.story.id,
			input.artifact.queryData,
			input.artifact.narratives,
			input.artifact.querySources,
			tx,
		);

		const [commitRow] = await tx
			.insert(s.storyRefreshCommit)
			.values({
				storyId: input.story.id,
				storyVersionId: version.id,
				parentVersionNumber,
				versionNumber,
				trigger: input.trigger,
				actorUserId: input.actorUserId ?? null,
				activityId: input.activityId ?? null,
				filterSnapshot,
				artifact: {
					queryData: input.artifact.queryData,
					narratives: input.artifact.narratives,
					querySources: input.artifact.querySources,
				},
				artifactDigest,
				queryCount: input.artifact.queryCount,
			})
			.returning()
			.execute();

		return {
			version,
			commit: {
				id: commitRow.id,
				storyId: commitRow.storyId,
				storyVersionId: commitRow.storyVersionId,
				versionNumber: commitRow.versionNumber,
				parentVersionNumber: commitRow.parentVersionNumber,
				trigger: commitRow.trigger,
				filterSnapshot: commitRow.filterSnapshot ?? {},
				artifactDigest: commitRow.artifactDigest,
				queryCount: commitRow.queryCount,
				committedAt: commitRow.createdAt.toISOString(),
			},
		};
	});
}

function hashArtifact(artifact: StoryRefreshArtifact, filterSnapshot: StoryFilterSelections): string {
	const payload = JSON.stringify({
		code: artifact.code,
		queryData: artifact.queryData,
		narratives: artifact.narratives,
		querySources: artifact.querySources,
		filterSnapshot,
	});
	return createHash('sha256').update(payload).digest('hex');
}

export async function restoreStoryRefreshCommit(input: {
	chatId?: string;
	storySlug?: string;
	storyId?: string;
	restoreVersionNumber: number;
	actorUserId: string;
}): Promise<{ version: DBStoryVersion }> {
	const targetVersion =
		input.chatId && input.storySlug
			? await storyQueries.getVersionByNumber(input.chatId, input.storySlug, input.restoreVersionNumber)
			: input.storyId
				? await storyQueries.getVersionByStoryIdAndNumber(input.storyId, input.restoreVersionNumber)
				: null;
	if (!targetVersion) {
		throw new TRPCError({ code: 'NOT_FOUND', message: 'Story version not found.' });
	}

	const commit = await storyRefreshCommitQueries.getStoryRefreshCommitByVersionId(targetVersion.id);
	if (!commit?.artifact) {
		throw new TRPCError({ code: 'BAD_REQUEST', message: 'This version is not a complete refresh snapshot.' });
	}
	const artifact = commit.artifact;

	const story = await storyQueries.getStoryById(targetVersion.storyId);
	if (!story) {
		throw new TRPCError({ code: 'NOT_FOUND', message: 'Story not found.' });
	}

	return db.transaction(async (tx) => {
		const [latestVersion] = await tx
			.select({ version: s.storyVersion.version })
			.from(s.storyVersion)
			.where(eq(s.storyVersion.storyId, targetVersion.storyId))
			.orderBy(desc(s.storyVersion.version))
			.limit(1)
			.execute();

		const [restoredVersion] = await tx
			.insert(s.storyVersion)
			.values({
				storyId: targetVersion.storyId,
				version: (latestVersion?.version ?? targetVersion.version) + 1,
				code: targetVersion.code,
				action: 'replace',
				source: 'user',
				origin: 'editor',
				authorId: input.actorUserId,
				sourceChatId: story.chatId,
			})
			.returning()
			.execute();

		if (targetVersion.format === 'custom') {
			await storyFileQueries.copyVersionFiles(targetVersion.id, restoredVersion.id, tx);
			await storyFileQueries.copyVersionBundle(targetVersion.id, restoredVersion.id, tx);
		}

		await storyQueries.upsertStoryDataCacheByStoryId(
			targetVersion.storyId,
			artifact.queryData,
			artifact.narratives,
			artifact.querySources as StoryQuerySources | undefined,
			tx,
		);

		return { version: restoredVersion };
	});
}
