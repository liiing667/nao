// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	publishStoryRefreshCommit,
	storyRefreshEventMatchesTarget,
	subscribeStoryRefreshCommits,
} from '@/lib/story-refresh-bus';
import type { StoryRefreshCommitEvent } from '@nao/shared/story-refresh';

class MockBroadcastChannel {
	static instances: MockBroadcastChannel[] = [];
	readonly name: string;
	private readonly messageListeners = new Set<(event: MessageEvent<StoryRefreshCommitEvent>) => void>();

	constructor(name: string) {
		this.name = name;
		MockBroadcastChannel.instances.push(this);
	}

	addEventListener(type: string, listener: (event: MessageEvent<StoryRefreshCommitEvent>) => void): void {
		if (type === 'message') {
			this.messageListeners.add(listener);
		}
	}

	removeEventListener(type: string, listener: (event: MessageEvent<StoryRefreshCommitEvent>) => void): void {
		if (type === 'message') {
			this.messageListeners.delete(listener);
		}
	}

	postMessage(_message: StoryRefreshCommitEvent): void {}

	emit(message: StoryRefreshCommitEvent): void {
		for (const listener of this.messageListeners) {
			listener({ data: message } as MessageEvent<StoryRefreshCommitEvent>);
		}
	}

	close() {
		MockBroadcastChannel.instances = MockBroadcastChannel.instances.filter((channel) => channel !== this);
	}
}

const commitEvent: StoryRefreshCommitEvent = {
	type: 'story-refresh-committed',
	chatId: 'chat-1',
	storySlug: 'revenue',
	commit: {
		id: 'commit-1',
		storyId: 'story-1',
		storyVersionId: 'version-9',
		versionNumber: 9,
		parentVersionNumber: 8,
		trigger: 'manual',
		filterSnapshot: { region: 'east' },
		artifactDigest: 'digest',
		queryCount: 2,
		committedAt: '2026-12-07T00:00:00.000Z',
	},
};

describe('story refresh commit bus', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('publishes a committed event on the cross-window channel', () => {
		vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
		const postMessage = vi.spyOn(MockBroadcastChannel.prototype, 'postMessage');

		publishStoryRefreshCommit(commitEvent);

		expect(postMessage).toHaveBeenCalledWith(commitEvent);
	});

	it('delivers committed events received from another window and unsubscribes', () => {
		vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
		const listener = vi.fn();
		const unsubscribe = subscribeStoryRefreshCommits(listener);
		const channel = MockBroadcastChannel.instances[0];

		channel.emit(commitEvent);
		expect(listener).toHaveBeenCalledWith(commitEvent);

		unsubscribe();
		channel.emit(commitEvent);
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it('matches a chat story by identity or a standalone story by id', () => {
		expect(
			storyRefreshEventMatchesTarget(commitEvent, { storyId: 'story-1', chatId: 'other', storySlug: 'other' }),
		).toBe(true);
		expect(
			storyRefreshEventMatchesTarget(commitEvent, { storyId: 'other', chatId: 'chat-1', storySlug: 'revenue' }),
		).toBe(true);
		expect(
			storyRefreshEventMatchesTarget(commitEvent, { storyId: 'other', chatId: 'chat-1', storySlug: 'other' }),
		).toBe(false);
	});
});
