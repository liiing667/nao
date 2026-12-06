import type { StoryFilterSelections } from './sql-template';
import type { StoryRefreshTrigger } from './types';

export type { StoryRefreshTrigger };

export interface StoryRefreshCommit {
	id: string;
	storyId: string;
	storyVersionId: string;
	versionNumber: number;
	parentVersionNumber: number;
	trigger: StoryRefreshTrigger;
	filterSnapshot: StoryFilterSelections;
	artifactDigest: string;
	queryCount: number;
	committedAt: string;
}

export interface StoryRefreshCommitEvent {
	type: 'story-refresh-committed';
	commit: StoryRefreshCommit;
	chatId?: string | null;
	storySlug?: string | null;
}

export type StoryRefreshFilterSnapshot = StoryFilterSelections;

export interface StoryRefreshCommitArtifact {
	queryData: Record<string, { data: unknown[]; columns: string[] }>;
	narratives: Record<string, string>;
	querySources?: unknown;
}
