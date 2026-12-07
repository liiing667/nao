import { memo, useCallback, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Link2Off } from 'lucide-react';
import type { CitationEvidence, ColumnLineageNode } from '@nao/shared';
import { cn } from '@/lib/utils';
import { formatSQL } from '@/lib/sql-formatter';
import { trpc } from '@/main';
import { useSidePanelActions } from '@/contexts/side-panel';
import { SidePanelHeader } from '@/components/side-panel/side-panel-header';

const HOVER_DELAY_MS = 500;
const POPOVER_MAX_HEIGHT = 400;
const VIEWPORT_PADDING = 8;

function computeTopOffset(triggerEl: HTMLElement): number {
	const rect = triggerEl.getBoundingClientRect();
	const overflow = rect.top + POPOVER_MAX_HEIGHT - window.innerHeight + VIEWPORT_PADDING;
	return overflow > 0 ? -overflow : 0;
}

function formatExecutedAt(epochMs: number): string {
	return new Date(epochMs).toLocaleString(undefined, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
	});
}

const describeDataRange = (evidence: CitationEvidence): string => {
	const rowCount = typeof evidence.rowCount === 'number' ? evidence.rowCount : undefined;
	const columnCount = evidence.columns?.length;
	const parts: string[] = [];
	if (typeof rowCount === 'number') {
		parts.push(`${rowCount.toLocaleString()} row${rowCount === 1 ? '' : 's'}`);
	}
	if (typeof columnCount === 'number' && columnCount > 0) {
		parts.push(`${columnCount} column${columnCount === 1 ? '' : 's'}`);
	}
	return parts.join(' · ');
};

export const CitationPopover = memo(
	({
		value,
		queryId,
		column,
		toolCallId,
	}: {
		value: string;
		queryId: string;
		column: string;
		toolCallId?: string;
	}) => {
		const [isOpen, setIsOpen] = useState(false);
		const hasOpened = useRef(false);
		const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
		const triggerRef = useRef<HTMLSpanElement>(null);
		const { open: openSidePanel } = useSidePanelActions();

		if (isOpen) {
			hasOpened.current = true;
		}

		const { data } = useQuery({
			...trpc.citation.get.queryOptions({ queryId, column, toolCallId }),
			enabled: hasOpened.current,
		});

		const topOffset = isOpen && triggerRef.current ? computeTopOffset(triggerRef.current) : 0;

		const handleMouseEnter = useCallback(() => {
			timerRef.current = setTimeout(() => setIsOpen(true), HOVER_DELAY_MS);
		}, []);

		const handleMouseLeave = useCallback(() => {
			if (timerRef.current) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
			setIsOpen(false);
		}, []);

		return (
			<span
				ref={triggerRef}
				className='relative inline'
				onMouseEnter={handleMouseEnter}
				onMouseLeave={handleMouseLeave}
			>
				<span className='cursor-help underline decoration-dotted decoration-muted-foreground/50 underline-offset-2'>
					{value}
				</span>
				{isOpen &&
					data &&
					(data.status === 'invalidated' ? (
						<InvalidatedEvidence
							topOffset={topOffset}
							queryId={data.queryId}
							executedAt={data.executedAt}
							onExpand={() => openSidePanel(<CitationSidePanel data={data} />)}
						/>
					) : (
						<PopoverContent
							topOffset={topOffset}
							data={data}
							onExpand={() => openSidePanel(<CitationSidePanel data={data} />)}
						/>
					))}
			</span>
		);
	},
);

function EvidenceHeader({
	queryId,
	executedAt,
	onExpand,
}: {
	queryId: string;
	executedAt?: number;
	onExpand?: () => void;
}) {
	return (
		<div className='flex items-start justify-between gap-2'>
			<div className='min-w-0'>
				<p className='font-medium text-muted-foreground'>Bound evidence</p>
				<p className='truncate font-mono text-[11px] text-muted-foreground'>{queryId}</p>
				{typeof executedAt === 'number' && (
					<p className='text-[11px] text-muted-foreground'>Executed {formatExecutedAt(executedAt)}</p>
				)}
			</div>
			{onExpand && (
				<button
					type='button'
					onClick={onExpand}
					className='rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground'
				>
					<ArrowUpRight className='size-3.5' />
				</button>
			)}
		</div>
	);
}

function InvalidatedEvidence({
	topOffset,
	queryId,
	executedAt,
	onExpand,
}: {
	topOffset: number;
	queryId: string;
	executedAt?: number;
	onExpand: () => void;
}) {
	return (
		<div className='absolute left-full z-50 pl-2' style={{ top: topOffset }} data-overflows-chat-group>
			<div
				className={cn(
					'w-[420px] max-h-[400px] overflow-auto',
					'rounded-lg border border-amber-500/40 bg-popover p-3 text-popover-foreground shadow-lg',
					'text-xs',
				)}
			>
				<EvidenceHeader queryId={queryId} executedAt={executedAt} onExpand={onExpand} />
				<div className='mt-3 flex items-start gap-2 rounded-md bg-amber-500/10 p-2 text-amber-700 dark:text-amber-400'>
					<Link2Off className='mt-0.5 size-3.5 shrink-0' />
					<div>
						<p className='font-medium'>Evidence no longer available</p>
						<p className='mt-0.5 text-muted-foreground'>
							The query result this answer cited was cleaned up. The number above is kept as written, but
							its source rows and SQL cannot be shown — and it is never replaced with a newer result.
						</p>
					</div>
				</div>
			</div>
		</div>
	);
}

const PopoverContent = memo(
	({ data, topOffset, onExpand }: { data: CitationEvidence; topOffset: number; onExpand: () => void }) => {
		const dataRange = describeDataRange(data);
		return (
			<div className='absolute left-full z-50 pl-2' style={{ top: topOffset }} data-overflows-chat-group>
				<div
					className={cn(
						'w-[420px] max-h-[400px] overflow-auto',
						'rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg',
						'text-xs',
					)}
				>
					<div className='space-y-3'>
						<EvidenceHeader queryId={data.queryId} executedAt={data.executedAt} onExpand={onExpand} />
						{dataRange && (
							<div className='rounded bg-muted px-2 py-1.5'>
								<span className='text-muted-foreground'>Bound data range: </span>
								<span className='font-medium'>{dataRange}</span>
							</div>
						)}
						<details className='rounded bg-muted text-[11px]'>
							<summary className='cursor-pointer select-none px-2 py-1.5 font-medium text-muted-foreground hover:text-foreground'>
								Show query
							</summary>
							<pre className='overflow-auto px-2 pb-2 font-mono whitespace-pre-wrap'>
								{data.sql_query}
							</pre>
						</details>
						<CitationSection title='Database Origin'>
							<p className='font-mono'>{data.database_id}</p>
						</CitationSection>
						{data.tables.length > 0 && (
							<CitationSection title='Main Tables'>
								<ul className='list-disc list-inside space-y-0.5 font-mono'>
									{data.tables.map((table) => (
										<li key={table.name}>{table.name}</li>
									))}
								</ul>
							</CitationSection>
						)}

						<CitationSection title='Column Lineage'>
							<LineageTree node={data.column_lineage} depth={0} />
						</CitationSection>
					</div>
				</div>
			</div>
		);
	},
);

function CitationSidePanel({ data }: { data: CitationEvidence }) {
	return (
		<div className='flex h-full min-h-0 flex-col bg-background'>
			<SidePanelHeader title='Citation' label='Bound query evidence' />
			<div className='flex-1 space-y-4 overflow-y-auto p-4'>
				<div>
					<p className='font-medium text-muted-foreground'>Query ID</p>
					<p className='font-mono text-xs'>{data.queryId}</p>
				</div>
				{typeof data.executedAt === 'number' && (
					<div>
						<p className='font-medium text-muted-foreground'>Executed at</p>
						<p className='text-xs'>{formatExecutedAt(data.executedAt)}</p>
					</div>
				)}
				{data.status === 'invalidated' ? (
					<div className='flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-400'>
						<Link2Off className='mt-0.5 size-4 shrink-0' />
						<div className='text-xs'>
							<p className='font-medium'>Evidence no longer available</p>
							<p className='mt-1 text-muted-foreground'>
								The pinned query result was cleaned up. This citation keeps the value as it was written
								in the answer; its original SQL and rows are unavailable and are never replaced by a
								newer result.
							</p>
						</div>
					</div>
				) : (
					<>
						{describeDataRange(data) && (
							<div>
								<p className='font-medium text-muted-foreground'>Bound data range</p>
								<p className='text-xs'>{describeDataRange(data)}</p>
							</div>
						)}
						<CitationSection title='SQL Query'>
							<pre className='overflow-x-auto rounded bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap'>
								{formatSQL(data.sql_query)}
							</pre>
						</CitationSection>

						<div>
							<p className='font-medium text-muted-foreground'>Database origin</p>
							<p className='font-mono'>{data.database_id}</p>
						</div>

						{data.tables.length > 0 && (
							<CitationSection title='Tables'>
								<div className='flex flex-wrap gap-1.5'>
									{data.tables.map((table) => (
										<span
											key={table.name}
											className='rounded bg-muted px-1.5 py-0.5 font-mono text-xs'
										>
											{table.name}
										</span>
									))}
								</div>
							</CitationSection>
						)}

						<CitationSection title='Column Lineage'>
							<LineageTree node={data.column_lineage} depth={0} />
						</CitationSection>
					</>
				)}
			</div>
		</div>
	);
}

function CitationSection({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<div>
			<div className='mb-1 font-medium text-muted-foreground'>{title}</div>
			{children}
		</div>
	);
}

function LineageTree({ node, depth }: { node: ColumnLineageNode; depth: number }) {
	const label = node.source_name ? `${node.source_name}.${node.name}` : node.name;

	return (
		<div style={{ paddingLeft: depth * 12 }}>
			<div className='font-mono'>
				{depth > 0 && <span className='text-muted-foreground mr-1'>←</span>}
				<span className={depth === 0 ? 'font-semibold' : ''}>{label}</span>
				{node.expression && <span className='ml-1 text-muted-foreground'>({node.expression})</span>}
				{node.reference_node_name && (
					<span className='ml-1 text-[10px] text-muted-foreground bg-muted px-1 rounded'>
						{node.reference_node_name}
					</span>
				)}
			</div>
			{node.sources.map((child, i) => (
				<LineageTree key={i} node={child} depth={depth + 1} />
			))}
		</div>
	);
}
