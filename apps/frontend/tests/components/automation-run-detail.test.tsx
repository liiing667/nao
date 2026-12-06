// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationRunDetailPage } from '@/components/automation-run-detail';

const retryRun = vi.fn();
const cancelRun = vi.fn();
const revokeRunStep = vi.fn();

const detail = {
	run: {
		id: 'run-1',
		automationId: 'automation-1',
		chatId: 'chat-1',
		status: 'failed',
		trigger: 'manual',
		startedAt: '2026-12-07T01:00:00.000Z',
		completedAt: '2026-12-07T01:02:00.000Z',
		errorMessage: 'Simulated crash after external step.',
		retryCount: 0,
		resumedAt: null,
	},
	automation: { id: 'automation-1', title: 'Weekly revenue automation', accessRole: 'owner' },
	steps: [
		{
			id: 'step-story',
			stepKey: 'tool:story-call',
			kind: 'story',
			toolName: 'story',
			status: 'succeeded',
			inputJson: { title: 'Weekly revenue' },
			outputJson: { story_id: 'story-1' },
			externalType: 'story',
			externalId: 'story-1',
			destination: 'Weekly revenue',
			notificationId: null,
			revocable: true,
			revokedAt: null,
			revokeError: null,
			attempt: 1,
			errorMessage: null,
			startedAt: '2026-12-07T01:00:10.000Z',
			completedAt: '2026-12-07T01:00:12.000Z',
		},
		{
			id: 'step-slack',
			stepKey: 'delivery:slack-call:C01',
			kind: 'delivery',
			toolName: 'send_automation_slack_message',
			status: 'succeeded',
			inputJson: { text: 'Report ready' },
			outputJson: { channel: 'C01', ok: true, threadId: '123.456' },
			externalType: 'slack_message',
			externalId: '123.456',
			destination: 'C01',
			notificationId: 'notification-1',
			revocable: true,
			revokedAt: null,
			revokeError: null,
			attempt: 1,
			errorMessage: null,
			startedAt: '2026-12-07T01:00:20.000Z',
			completedAt: '2026-12-07T01:00:21.000Z',
		},
	],
};

vi.mock('@/main', () => ({
	trpc: {
		automation: {
			getRun: {
				queryKey: (input: { runId: string }) => ['automation', 'getRun', input.runId],
				queryOptions: () => ({ queryKey: ['automation', 'getRun', 'run-1'], queryFn: async () => detail }),
			},
			get: { queryKey: (input: { id: string }) => ['automation', 'get', input.id] },
			feed: { queryKey: () => ['automation', 'feed'] },
			retryRun: {
				mutationOptions: (options: unknown) => ({ ...(options as object), mutationFn: async () => retryRun() }),
			},
			cancelRun: {
				mutationOptions: (options: unknown) => ({
					...(options as object),
					mutationFn: async () => cancelRun(),
				}),
			},
			revokeRunStep: {
				mutationOptions: (options: unknown) => ({
					...(options as object),
					mutationFn: async (input: { stepId: string }) => {
						revokeRunStep(input);
						return { step: detail.steps[1], revoked: true };
					},
				}),
			},
		},
		notification: { list: { queryKey: () => ['notification', 'list'] } },
	},
}));

vi.mock('@tanstack/react-router', () => ({
	Link: ({ to, params, children, ...props }: any) => {
		const href = String(to)
			.replace('$runId', params?.runId ?? '')
			.replace('$automationId', params?.automationId ?? '')
			.replace('$chatId', params?.chatId ?? '');
		return (
			<a href={href} {...props}>
				{children}
			</a>
		);
	},
}));

vi.mock('@/lib/utils', () => ({
	cn: (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' '),
}));

vi.mock('@/components/ui/button', () => ({
	Button: ({ children, onClick, disabled, isLoading, asChild }: any) => {
		if (asChild) {
			return <>{children}</>;
		}
		return (
			<button type='button' onClick={onClick} disabled={disabled || isLoading}>
				{children}
			</button>
		);
	},
}));

vi.mock('@/components/ui/badge', () => ({
	Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock('@/components/ui/skeleton', () => ({ Skeleton: () => <div data-testid='skeleton' /> }));

vi.mock('@/components/ui/confirmation-dialog', () => ({
	ConfirmationDialog: ({ open, onConfirm, confirmLabel }: any) =>
		open ? (
			<div role='dialog'>
				<button type='button' onClick={onConfirm}>
					{confirmLabel}
				</button>
			</div>
		) : null,
}));

vi.mock('lucide-react', () => {
	const Icon = () => null;
	return {
		ArrowLeft: Icon,
		Ban: Icon,
		Check: Icon,
		ExternalLink: Icon,
		FileText: Icon,
		Inbox: Icon,
		Loader2: Icon,
		Play: Icon,
		RotateCw: Icon,
		Send: Icon,
		Undo2: Icon,
		Wrench: Icon,
		X: Icon,
	};
});

function renderPage() {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={queryClient}>
			<AutomationRunDetailPage runId='run-1' />
		</QueryClientProvider>,
	);
}

describe('AutomationRunDetailPage', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(cleanup);

	it('shows persisted external steps and retries the same run', async () => {
		renderPage();

		await waitFor(() => expect(screen.getByText('Persisted steps and external results')).toBeTruthy());
		expect(screen.getByText('story')).toBeTruthy();
		expect(screen.getByText('send_automation_slack_message')).toBeTruthy();
		expect(screen.getByText(/story-1/)).toBeTruthy();
		expect(screen.getByText(/123\.456/)).toBeTruthy();
		expect(screen.getByRole('button', { name: /Resume unfinished steps/ })).toBeTruthy();

		fireEvent.click(screen.getByRole('button', { name: /Resume unfinished steps/ }));
		await waitFor(() => expect(retryRun).toHaveBeenCalledOnce());
	});

	it('revokes a recorded Slack delivery after confirmation', async () => {
		renderPage();

		await waitFor(() => expect(screen.getByText('Persisted steps and external results')).toBeTruthy());
		const slackRow = screen.getByText('send_automation_slack_message').closest('li');
		expect(slackRow).not.toBeNull();
		fireEvent.click(within(slackRow as HTMLElement).getByRole('button', { name: /Revoke/ }));

		const confirm = await screen.findByRole('button', { name: 'Revoke result' });
		fireEvent.click(confirm);

		await waitFor(() => expect(revokeRunStep).toHaveBeenCalledWith({ runId: 'run-1', stepId: 'step-slack' }));
	});
});
