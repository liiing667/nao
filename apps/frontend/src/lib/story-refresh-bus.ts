import type { StoryRefreshCommitEvent } from '@nao/shared/story-refresh';

const CHANNEL_NAME = 'nao-story-refresh-commits-v1';

export type StoryRefreshTarget = {
	storyId?: string | null;
	chatId?: string | null;
	storySlug?: string | null;
};

type MessageHandler = (event: StoryRefreshCommitEvent) => void;

let broadcastChannel: BroadcastChannel | null | undefined;

function getBroadcastChannel(): BroadcastChannel | null {
	if (typeof BroadcastChannel === 'undefined') {
		return null;
	}
	if (!broadcastChannel) {
		broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
	}
	return broadcastChannel;
}

export function publishStoryRefreshCommit(event: StoryRefreshCommitEvent): void {
	const channel = getBroadcastChannel();
	if (channel) {
		channel.postMessage(event);
		return;
	}
	window.dispatchEvent(new CustomEvent<StoryRefreshCommitEvent>(CHANNEL_NAME, { detail: event }));
}

export function subscribeStoryRefreshCommits(listener: MessageHandler): () => void {
	const channel = getBroadcastChannel();
	if (channel) {
		const handler = (message: MessageEvent<StoryRefreshCommitEvent>) => {
			if (message.data?.type === 'story-refresh-committed') {
				listener(message.data);
			}
		};
		channel.addEventListener('message', handler);
		return () => channel.removeEventListener('message', handler);
	}

	const handler = (event: Event) => {
		const message = (event as CustomEvent<StoryRefreshCommitEvent>).detail;
		if (message?.type === 'story-refresh-committed') {
			listener(message);
		}
	};
	window.addEventListener(CHANNEL_NAME, handler);
	return () => window.removeEventListener(CHANNEL_NAME, handler);
}

export function storyRefreshEventMatchesTarget(event: StoryRefreshCommitEvent, target: StoryRefreshTarget): boolean {
	if (target.storyId && event.commit.storyId === target.storyId) {
		return true;
	}
	return Boolean(
		target.chatId && target.storySlug && event.chatId === target.chatId && event.storySlug === target.storySlug,
	);
}
