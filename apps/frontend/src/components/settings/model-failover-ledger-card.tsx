import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, ShieldCheck } from 'lucide-react';

import { ModelSelectField, type AvailableModel } from '@/components/settings/model-select-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SettingsCard } from '@/components/ui/settings-card';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePermissions } from '@/hooks/use-permissions';
import { cn } from '@/lib/utils';
import { trpc } from '@/main';
import type { ModelFailoverAttemptStatus } from '@nao/backend/model-failover';

interface FailoverFormState {
	enabled: boolean;
	fallback: AvailableModel | null;
	timeoutMs: number;
	maxConcurrency: number;
	queueTimeoutMs: number;
}

const DEFAULT_FORM: FailoverFormState = {
	enabled: false,
	fallback: null,
	timeoutMs: 20_000,
	maxConcurrency: 2,
	queueTimeoutMs: 5_000,
};

export function ModelFailoverLedgerCard() {
	const { isAdmin } = usePermissions();
	const queryClient = useQueryClient();
	const settingsQuery = useQuery(trpc.project.getAgentSettings.queryOptions());
	const modelsQuery = useQuery(trpc.project.getDefaultModels.queryOptions());
	const ledgerQuery = useQuery({
		...trpc.modelFailover.listRecent.queryOptions({ limit: 20 }),
		refetchInterval: 4_000,
	});

	const [form, setForm] = useState<FailoverFormState>(DEFAULT_FORM);

	useEffect(() => {
		const settings = settingsQuery.data?.modelFailover;
		if (!settings) {
			return;
		}
		setForm({
			enabled: settings.enabled,
			fallback: settings.fallback ? (settings.fallback as AvailableModel) : null,
			timeoutMs: settings.timeoutMs,
			maxConcurrency: settings.maxConcurrency,
			queueTimeoutMs: settings.queueTimeoutMs ?? DEFAULT_FORM.queueTimeoutMs,
		});
	}, [settingsQuery.data]);

	const availableModels = useMemo(
		() => (modelsQuery.data?.availableModels ?? []) as AvailableModel[],
		[modelsQuery.data],
	);

	const saveSettings = useMutation(
		trpc.project.updateAgentSettings.mutationOptions({
			onSuccess: async () => {
				await queryClient.invalidateQueries({ queryKey: trpc.project.getAgentSettings.queryKey() });
				await queryClient.invalidateQueries({ queryKey: trpc.modelFailover.listRecent.queryKey() });
			},
		}),
	);

	const attempts = useMemo(() => (ledgerQuery.data?.runs ?? []).flatMap((run) => run.attempts), [ledgerQuery.data]);
	const hasActiveAttempts = attempts.some(
		(attempt) => attempt.status === 'queued' || attempt.status === 'waiting' || attempt.status === 'running',
	);

	const handleSave = () => {
		saveSettings.mutate({
			modelFailover: {
				enabled: form.enabled,
				fallback: form.fallback
					? {
							provider: form.fallback.provider,
							modelId: form.fallback.modelId,
							...(form.fallback.llmConfigId ? { llmConfigId: form.fallback.llmConfigId } : {}),
					  }
					: null,
				timeoutMs: clampInteger(form.timeoutMs, 250, 120_000, 20_000),
				maxConcurrency: clampInteger(form.maxConcurrency, 1, 16, 2),
				queueTimeoutMs: clampInteger(form.queueTimeoutMs, 250, 60_000, 5_000),
			},
		});
	};

	return (
		<SettingsCard
			icon={<ArrowRightLeft className='size-4' />}
			title='Model failover and budget attempt ledger'
			description='Transfer a timed-out primary call to the configured backup, keep every attempt and billing result, and release queued backup slots after cancellation. Only the successful answer is charged through the project budget.'
			action={
				<Button
					size='sm'
					onClick={handleSave}
					disabled={!isAdmin || saveSettings.isPending || settingsQuery.isPending}
					isLoading={saveSettings.isPending}
				>
					Save failover
				</Button>
			}
		>
			<div className='grid gap-4 rounded-lg border border-border bg-muted/30 p-4 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(120px,0.7fr))]'>
				<div className='flex items-start justify-between gap-4 md:col-span-1'>
					<div className='space-y-1'>
						<div className='text-sm font-medium'>Enable failure transfer</div>
						<p className='text-xs text-muted-foreground'>
							Primary timeouts and provider failures try the backup model with a bounded queue.
						</p>
					</div>
					<Switch
						checked={form.enabled}
						disabled={!isAdmin}
						onCheckedChange={(enabled) => setForm((current) => ({ ...current, enabled }))}
						aria-label='Enable model failure transfer'
					/>
				</div>
				<ModelSelectField
					label='Backup model'
					description='Used only after the primary attempt fails or times out.'
					value={form.fallback}
					availableModels={availableModels}
					disabled={!isAdmin || !form.enabled}
					defaultOption={{ label: 'No backup model' }}
					onChange={(fallback) =>
						setForm((current) => ({ ...current, fallback: fallback as AvailableModel | null }))
					}
				/>
				<NumberField
					label='Timeout (ms)'
					value={form.timeoutMs}
					disabled={!isAdmin || !form.enabled}
					onChange={(timeoutMs) => setForm((current) => ({ ...current, timeoutMs }))}
				/>
				<NumberField
					label='Backup slots'
					value={form.maxConcurrency}
					disabled={!isAdmin || !form.enabled}
					onChange={(maxConcurrency) => setForm((current) => ({ ...current, maxConcurrency }))}
				/>
			</div>

			<div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
				<Badge variant='secondary'>{ledgerQuery.data?.counts.total ?? 0} attempts</Badge>
				<Badge variant='success'>{ledgerQuery.data?.counts.succeeded ?? 0} succeeded</Badge>
				<Badge variant='error'>{ledgerQuery.data?.counts.timedOut ?? 0} timeouts</Badge>
				<Badge variant='error'>{ledgerQuery.data?.counts.failed ?? 0} failures</Badge>
				<Badge variant='viewer'>{ledgerQuery.data?.counts.cancelled ?? 0} cancelled</Badge>
				{(ledgerQuery.data?.counts.waiting ?? 0) + (ledgerQuery.data?.counts.running ?? 0) > 0 && (
					<Badge variant='context_admin'>{hasActiveAttempts ? 'Waiting or running' : 'Active'}</Badge>
				)}
				<span className='ml-auto inline-flex items-center gap-1.5 font-medium text-foreground'>
					<ShieldCheck className='size-3.5 text-green-600 dark:text-green-500' />
					Billed ledger ${(ledgerQuery.data?.billedCostUsd ?? 0).toFixed(6)} · estimated $
					{(ledgerQuery.data?.estimatedCostUsd ?? 0).toFixed(6)}
				</span>
			</div>

			<div className='overflow-x-auto rounded-lg border border-border'>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Time</TableHead>
							<TableHead>Attempt</TableHead>
							<TableHead>Route / model</TableHead>
							<TableHead>Status</TableHead>
							<TableHead className='text-right'>Wait</TableHead>
							<TableHead className='text-right'>Duration</TableHead>
							<TableHead className='text-right'>Cost</TableHead>
							<TableHead>Billing</TableHead>
							<TableHead>Error</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{attempts.length === 0 ? (
							<TableRow>
								<TableCell colSpan={9} className='h-24 text-center text-sm text-muted-foreground'>
									No failover attempts yet. Run a chat with the primary endpoint delayed or failing.
								</TableCell>
							</TableRow>
						) : (
							attempts.map((attempt) => (
								<TableRow key={attempt.id} data-testid='model-failover-attempt-row'>
									<TableCell className='whitespace-nowrap text-xs text-muted-foreground'>
										{new Date(attempt.createdAt).toLocaleTimeString()}
									</TableCell>
									<TableCell className='font-mono text-xs'>
										#{attempt.sequence}
										<span className='ml-1 text-muted-foreground'>{attempt.role}</span>
									</TableCell>
									<TableCell>
										<div className='flex flex-col'>
											<span className='text-sm font-medium'>{attempt.modelId}</span>
											<span className='text-xs text-muted-foreground'>
												{attempt.provider}
												{attempt.llmConfigId ? ` · ${attempt.llmConfigId.slice(0, 8)}` : ''}
											</span>
										</div>
									</TableCell>
									<TableCell>
										<AttemptStatusBadge
											status={attempt.status}
											queuePosition={attempt.queuePosition}
										/>
									</TableCell>
									<TableCell className='text-right text-xs tabular-nums'>
										{attempt.waitMs != null ? `${attempt.waitMs}ms` : '—'}
									</TableCell>
									<TableCell className='text-right text-xs tabular-nums'>
										{attempt.durationMs != null ? `${attempt.durationMs}ms` : '—'}
									</TableCell>
									<TableCell className='text-right text-xs tabular-nums'>
										${(attempt.cost?.totalCost ?? attempt.costUsd ?? 0).toFixed(6)}
									</TableCell>
									<TableCell>
										<Badge variant={attempt.billingStatus === 'billed' ? 'success' : 'viewer'}>
											{attempt.billingStatus}
										</Badge>
									</TableCell>
									<TableCell
										className='max-w-56 truncate text-xs text-destructive'
										title={attempt.errorMessage ?? ''}
									>
										{attempt.errorMessage ?? '—'}
									</TableCell>
								</TableRow>
							))
						)}
					</TableBody>
				</Table>
			</div>

			{saveSettings.isError && <p className='text-sm text-destructive'>{saveSettings.error.message}</p>}
		</SettingsCard>
	);
}

function NumberField({
	label,
	value,
	disabled,
	onChange,
}: {
	label: string;
	value: number;
	disabled: boolean;
	onChange: (value: number) => void;
}) {
	return (
		<label className='grid gap-1.5 text-xs font-medium text-foreground'>
			{label}
			<Input
				type='number'
				min={1}
				value={Number.isFinite(value) ? value : ''}
				disabled={disabled}
				onChange={(event) => onChange(Number(event.target.value))}
				className='h-9'
			/>
		</label>
	);
}

function AttemptStatusBadge({
	status,
	queuePosition,
}: {
	status: ModelFailoverAttemptStatus;
	queuePosition: number | null;
}) {
	const variant = getStatusVariant(status);
	const label =
		status === 'waiting' && queuePosition != null ? `waiting #${queuePosition}` : status.replace('_', ' ');
	return (
		<Badge variant={variant} className={cn('capitalize')} data-status={status}>
			{label}
		</Badge>
	);
}

function getStatusVariant(
	status: ModelFailoverAttemptStatus,
): 'success' | 'error' | 'context_admin' | 'viewer' | 'secondary' {
	switch (status) {
		case 'succeeded':
			return 'success';
		case 'timed_out':
		case 'failed':
			return 'error';
		case 'running':
		case 'waiting':
		case 'queued':
			return 'context_admin';
		case 'cancelled':
			return 'viewer';
		default:
			return 'secondary';
	}
}

function clampInteger(value: number, min: number, max: number, fallback: number): number {
	if (!Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(max, Math.max(min, Math.floor(value)));
}
