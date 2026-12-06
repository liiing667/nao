import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
	ArrowLeft,
	Ban,
	Check,
	ExternalLink,
	FileText,
	Inbox,
	Loader2,
	Play,
	RotateCw,
	Send,
	Undo2,
	Wrench,
	X,
} from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { trpc } from '@/main';

type DateLike = string | Date | null;

type AutomationRunStep = {
	id: string;
	stepKey: string;
	kind: string;
	toolName: string | null;
	status: string;
	inputJson: unknown;
	outputJson: unknown;
	externalType: string | null;
	externalId: string | null;
	destination: string | null;
	notificationId: string | null;
	revocable: boolean;
	revokedAt: DateLike;
	revokeError: string | null;
	attempt: number;
	errorMessage: string | null;
	startedAt: DateLike;
	completedAt: DateLike;
};

type AutomationRun = {
	id: string;
	automationId: string;
	chatId: string | null;
	status: 'running' | 'completed' | 'failed' | 'cancelled' | string;
	trigger: string | null;
	startedAt: DateLike;
	completedAt: DateLike;
	errorMessage: string | null;
	retryCount: number;
	resumedAt: DateLike;
};

type AutomationSummary = {
	id: string;
	title: string;
	accessRole: 'owner' | 'editor' | 'viewer' | string;
};

type AutomationRunDetailData = {
	run: AutomationRun;
	steps: AutomationRunStep[];
	automation: AutomationSummary | null;
};

export function AutomationRunDetailPage({ runId }: { runId: string }) {
	const queryClient = useQueryClient();
	const [revokeTarget, setRevokeTarget] = useState<AutomationRunStep | null>(null);
	const [revokeNotice, setRevokeNotice] = useState<string | null>(null);

	const detailQuery = useQuery(
		trpc.automation.getRun.queryOptions(
			{ runId },
			{
				refetchInterval: (query) =>
					query.state.data?.run.status === 'running' ||
					query.state.data.steps.some((step) => step.status === 'running' || step.status === 'pending')
						? 1_500
						: false,
			},
		),
	);

	const detail = detailQuery.data as AutomationRunDetailData | undefined;
	const automationId = detail?.automation?.id ?? detail?.run.automationId ?? '';

	const invalidateRunViews = () =>
		Promise.all([
			queryClient.invalidateQueries({ queryKey: trpc.automation.getRun.queryKey({ runId }) }),
			...(automationId
				? [queryClient.invalidateQueries({ queryKey: trpc.automation.get.queryKey({ id: automationId }) })]
				: []),
			queryClient.invalidateQueries({ queryKey: trpc.automation.feed.queryKey() }),
			queryClient.invalidateQueries({ queryKey: trpc.notification.list.queryKey() }),
		]);

	const retryRun = useMutation(
		trpc.automation.retryRun.mutationOptions({
			onSuccess: invalidateRunViews,
		}),
	);
	const cancelRun = useMutation(
		trpc.automation.cancelRun.mutationOptions({
			onSuccess: invalidateRunViews,
		}),
	);
	const revokeStep = useMutation(
		trpc.automation.revokeRunStep.mutationOptions({
			onSuccess: async (result) => {
				setRevokeTarget(null);
				if (!result.revoked) {
					setRevokeNotice(result.message ?? 'This external result cannot be revoked automatically.');
				}
				await invalidateRunViews();
			},
		}),
	);

	if (detailQuery.isLoading) {
		return <AutomationRunDetailSkeleton />;
	}

	if (detailQuery.isError || !detail) {
		return (
			<div className='mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-10 md:px-8'>
				<BackLink automationId={automationId} />
				<div className='rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive'>
					{detailQuery.error?.message || 'Automation run not found.'}
				</div>
				<Button variant='outline' size='sm' onClick={() => detailQuery.refetch()}>
					<RotateCw className='size-3.5' /> Try again
				</Button>
			</div>
		);
	}

	const { run, steps, automation } = detail;
	const canEdit = automation?.accessRole === 'owner' || automation?.accessRole === 'editor';
	const isRunning = run.status === 'running';
	const isTerminalFailure = run.status === 'failed' || run.status === 'cancelled';
	const counts = summarizeSteps(steps);

	return (
		<div className='h-full overflow-y-auto bg-background'>
			<div className='mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6 md:px-8 md:py-8'>
				<div className='flex flex-wrap items-center justify-between gap-3'>
					<BackLink automationId={automationId} />
					<Button variant='ghost' size='sm' asChild>
						<Link to='/inbox'>
							<Inbox className='size-3.5' /> Notification records
						</Link>
					</Button>
				</div>

				<section className='rounded-2xl border bg-background/70 p-5 shadow-xs'>
					<div className='flex flex-wrap items-start justify-between gap-4'>
						<div className='min-w-0 space-y-2'>
							<div className='flex flex-wrap items-center gap-2'>
								<h1 className='text-xl font-semibold tracking-tight'>
									{automation?.title ?? 'Automation run'}
								</h1>
								<RunStatusBadge status={run.status} />
								{run.retryCount > 0 && <Badge variant='secondary'>Retry {run.retryCount}</Badge>}
							</div>
							<div className='flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground'>
								<span>Started {formatDateTime(run.startedAt)}</span>
								{run.completedAt && <span>Finished {formatDateTime(run.completedAt)}</span>}
								{run.trigger && <span>Trigger: {run.trigger}</span>}
								{run.chatId && automation?.accessRole === 'owner' && (
									<Link
										to='/$chatId'
										params={{ chatId: run.chatId }}
										className='inline-flex items-center gap-1 font-medium text-primary hover:underline'
									>
										Open run chat <ExternalLink className='size-3' />
									</Link>
								)}
							</div>
						</div>
						<div className='flex flex-wrap items-center gap-2'>
							{isRunning && canEdit && (
								<Button
									variant='destructive-soft'
									size='sm'
									isLoading={cancelRun.isPending && cancelRun.variables?.runId === run.id}
									disabled={cancelRun.isPending}
									onClick={() => cancelRun.mutate({ runId: run.id })}
								>
									<Ban className='size-4' /> Cancel run
								</Button>
							)}
							{isTerminalFailure && canEdit && (
								<Button
									size='sm'
									isLoading={retryRun.isPending}
									disabled={retryRun.isPending || cancelRun.isPending}
									onClick={() => retryRun.mutate({ runId: run.id })}
								>
									<Play className='size-4' /> Resume unfinished steps
								</Button>
							)}
						</div>
					</div>

					{run.errorMessage && (
						<p className='mt-4 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive'>
							{run.errorMessage}
						</p>
					)}

					<div className='mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4'>
						<StepCountCard label='Steps' value={steps.length} />
						<StepCountCard label='Succeeded' value={counts.succeeded} tone='success' />
						<StepCountCard label='Failed' value={counts.failed} tone='destructive' />
						<StepCountCard label='Deliveries' value={counts.deliveries} />
					</div>
					{isTerminalFailure && canEdit && (
						<p className='mt-3 text-xs text-muted-foreground'>
							Retry reuses this run, its chat, and every successful external result. Only unfinished or
							failed steps are executed again.
						</p>
					)}
				</section>

				{revokeNotice && (
					<div className='flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'>
						<span>{revokeNotice}</span>
						<Button
							variant='ghost'
							size='icon-xs'
							aria-label='Dismiss notice'
							onClick={() => setRevokeNotice(null)}
						>
							<X className='size-3.5' />
						</Button>
					</div>
				)}

				<section className='rounded-2xl border bg-background/70 shadow-xs'>
					<div className='border-b px-5 py-4'>
						<h2 className='text-sm font-semibold'>Persisted steps and external results</h2>
						<p className='mt-0.5 text-xs text-muted-foreground'>
							Each tool call and delivery is saved immediately, including the external id or destination.
						</p>
					</div>
					{steps.length === 0 ? (
						<p className='px-5 py-10 text-center text-sm text-muted-foreground'>
							No step records were written for this run.
						</p>
					) : (
						<ol className='divide-y'>
							{steps.map((step, index) => (
								<StepRow
									key={step.id}
									step={step}
									index={index + 1}
									canRevoke={canEdit}
									isRevoking={revokeStep.isPending && revokeStep.variables?.stepId === step.id}
									onRevoke={() => setRevokeTarget(step)}
								/>
							))}
						</ol>
					)}
				</section>
			</div>

			<ConfirmationDialog
				open={revokeTarget !== null}
				onOpenChange={(open) => !open && setRevokeTarget(null)}
				title='Revoke this external result?'
				description={
					revokeTarget
						? `This will attempt to remove or mark the recorded ${revokeTarget.externalType ?? revokeTarget.kind} result at ${revokeTarget.destination ?? revokeTarget.externalId ?? 'its external destination'}. Actions that cannot be recalled, such as email, will remain recorded with a limitation note.`
						: ''
				}
				confirmLabel='Revoke result'
				isPending={revokeStep.isPending}
				onConfirm={() => {
					if (revokeTarget) {
						revokeStep.mutate({ runId: run.id, stepId: revokeTarget.id });
					}
				}}
			/>
		</div>
	);
}

function BackLink({ automationId }: { automationId: string }) {
	if (!automationId) {
		return <span />;
	}
	return (
		<Button variant='ghost' size='sm' asChild className='-ml-2'>
			<Link to='/automations/$automationId' params={{ automationId }}>
				<ArrowLeft className='size-4' /> Automations
			</Link>
		</Button>
	);
}

function StepRow({
	step,
	index,
	canRevoke,
	isRevoking,
	onRevoke,
}: {
	step: AutomationRunStep;
	index: number;
	canRevoke: boolean;
	isRevoking: boolean;
	onRevoke: () => void;
}) {
	const [expanded, setExpanded] = useState(false);
	const isRunning = step.status === 'running' || step.status === 'pending';
	const hasInput = step.inputJson !== null && step.inputJson !== undefined;
	const hasOutput = step.outputJson !== null && step.outputJson !== undefined;
	const canShowPayload = hasInput || hasOutput;
	const externalUrl = getExternalUrl(step);
	const canRevokeStep = canRevoke && step.revocable && step.status === 'succeeded';

	return (
		<li className='px-5 py-4'>
			<div className='flex items-start gap-3'>
				<StepStatusIcon status={step.status} kind={step.kind} />
				<div className='min-w-0 flex-1'>
					<div className='flex flex-wrap items-center gap-2'>
						<span className='text-xs font-mono text-muted-foreground tabular-nums'>{index}</span>
						<span className='truncate text-sm font-medium'>{step.toolName ?? step.kind}</span>
						<StepStatusBadge status={step.status} />
						{step.attempt > 1 && <Badge variant='secondary'>attempt {step.attempt}</Badge>}
						{step.revokedAt && <Badge variant='outline'>Revoked {formatDateTime(step.revokedAt)}</Badge>}
					</div>

					<div className='mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground'>
						<span>{formatDateTime(step.startedAt)}</span>
						{step.destination && <span className='truncate'>Destination: {step.destination}</span>}
						{step.externalId && <span className='truncate font-mono'>External: {step.externalId}</span>}
						{externalUrl && (
							<a
								href={externalUrl}
								target='_blank'
								rel='noreferrer'
								className='inline-flex items-center gap-1 font-medium text-primary hover:underline'
							>
								Open external result <ExternalLink className='size-3' />
							</a>
						)}
					</div>

					{step.errorMessage && <p className='mt-2 text-xs text-destructive'>{step.errorMessage}</p>}
					{step.revokeError && (
						<p className='mt-2 text-xs text-amber-700 dark:text-amber-300'>{step.revokeError}</p>
					)}

					<div className='mt-2 flex flex-wrap items-center gap-2'>
						{canShowPayload && (
							<Button
								variant='ghost'
								size='sm'
								className='h-7 px-2 text-xs'
								onClick={() => setExpanded((value) => !value)}
							>
								{expanded ? 'Hide payload' : 'View recorded payload'}
							</Button>
						)}
						{canRevokeStep && (
							<Button
								variant='outline'
								size='sm'
								className='h-7 gap-1 px-2 text-xs'
								isLoading={isRevoking}
								onClick={onRevoke}
							>
								<Undo2 className='size-3' /> Revoke
							</Button>
						)}
					</div>

					{expanded && (
						<div className='mt-2 grid gap-2 md:grid-cols-2'>
							<PayloadPanel label='Input' value={step.inputJson} />
							<PayloadPanel label='External result' value={step.outputJson} />
						</div>
					)}
				</div>
			</div>
		</li>
	);
}

function PayloadPanel({ label, value }: { label: string; value: unknown }) {
	return (
		<details className='rounded-lg border bg-muted/30'>
			<summary className='cursor-pointer px-3 py-2 text-xs font-medium text-muted-foreground'>{label}</summary>
			<pre className='max-h-72 overflow-auto border-t px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap break-words'>
				{formatJson(value)}
			</pre>
		</details>
	);
}

function StepStatusIcon({ status, kind }: { status: string; kind: string }) {
	const className = 'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border';
	if (status === 'succeeded' || status === 'revoked') {
		return (
			<span
				className={cn(
					className,
					'border-green-200 bg-green-50 text-green-600 dark:border-green-900 dark:bg-green-950/40 dark:text-green-400',
				)}
			>
				<Check className='size-4' />
			</span>
		);
	}
	if (status === 'failed') {
		return (
			<span className={cn(className, 'border-destructive/30 bg-destructive/10 text-destructive')}>
				<X className='size-4' />
			</span>
		);
	}
	if (status === 'cancelled' || status === 'skipped') {
		return (
			<span className={cn(className, 'border-muted bg-muted text-muted-foreground')}>
				<Ban className='size-4' />
			</span>
		);
	}
	if (status === 'running' || status === 'pending') {
		return (
			<span className={cn(className, 'border-primary/30 bg-primary/10 text-primary')}>
				<Loader2 className='size-4 animate-spin' />
			</span>
		);
	}
	const Icon = kind === 'delivery' ? Send : kind === 'story' ? FileText : Wrench;
	return (
		<span className={cn(className, 'border-muted bg-muted/50 text-muted-foreground')}>
			<Icon className='size-4' />
		</span>
	);
}

function RunStatusBadge({ status }: { status: string }) {
	return <Badge variant={runStatusVariant(status)}>{status}</Badge>;
}

function StepStatusBadge({ status }: { status: string }) {
	return (
		<Badge variant={stepStatusVariant(status)} className='capitalize'>
			{status}
		</Badge>
	);
}

function runStatusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' | 'success' {
	if (status === 'completed') return 'success';
	if (status === 'failed') return 'destructive';
	if (status === 'cancelled') return 'outline';
	if (status === 'running') return 'default';
	return 'secondary';
}

function stepStatusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' | 'success' {
	if (status === 'succeeded' || status === 'revoked') return 'success';
	if (status === 'failed') return 'destructive';
	if (status === 'cancelled' || status === 'skipped') return 'outline';
	if (status === 'running' || status === 'pending') return 'default';
	return 'secondary';
}

function StepCountCard({
	label,
	value,
	tone = 'default',
}: {
	label: string;
	value: number;
	tone?: 'default' | 'success' | 'destructive';
}) {
	return (
		<div className='rounded-xl border bg-background px-3 py-2'>
			<div
				className={cn(
					'text-lg font-semibold tabular-nums',
					tone === 'success' && 'text-green-600 dark:text-green-400',
					tone === 'destructive' && 'text-destructive',
				)}
			>
				{value}
			</div>
			<div className='text-[11px] text-muted-foreground'>{label}</div>
		</div>
	);
}

function summarizeSteps(steps: AutomationRunStep[]) {
	return {
		succeeded: steps.filter((step) => step.status === 'succeeded' || step.status === 'revoked').length,
		failed: steps.filter((step) => step.status === 'failed').length,
		deliveries: steps.filter((step) => step.kind === 'delivery').length,
	};
}

function getExternalUrl(step: AutomationRunStep): string | null {
	if (!step.externalId || /^https?:\/\//.test(step.externalId)) {
		return step.externalId && /^https?:\/\//.test(step.externalId) ? step.externalId : null;
	}
	const output = step.outputJson as { url?: unknown } | null;
	if (output && typeof output.url === 'string' && /^https?:\/\//.test(output.url)) {
		return output.url;
	}
	return null;
}

function formatDateTime(value: DateLike): string {
	if (!value) return '—';
	const date = value instanceof Date ? value : new Date(value);
	return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function formatJson(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

function AutomationRunDetailSkeleton() {
	return (
		<div className='mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-8 md:px-8'>
			<Skeleton className='h-8 w-40' />
			<Skeleton className='h-40 w-full rounded-2xl' />
			<Skeleton className='h-96 w-full rounded-2xl' />
		</div>
	);
}
