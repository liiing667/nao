import { Link2Off } from 'lucide-react';

/**
 * Shown by evidence-bound views (charts, tables) when the exact query result they were created
 * from has been cleaned up. The view must never silently switch to a newer result for the same
 * query id; it reports the broken binding instead.
 */
export function EvidenceInvalidatedNotice({ queryId }: { queryId?: string }) {
	return (
		<div
			role='status'
			className='my-2 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400'
		>
			<Link2Off className='mt-0.5 size-4 shrink-0' aria-hidden />
			<div>
				<p className='font-medium'>Bound query result no longer available</p>
				<p className='mt-1 text-muted-foreground'>
					The immutable result
					{queryId ? (
						<>
							{' '}
							for <span className='font-mono'>{queryId}</span>
						</>
					) : null}{' '}
					that produced this view was cleaned up. It is not replaced with newer data — re-run the query and
					rebuild the view to get fresh evidence.
				</p>
			</div>
		</div>
	);
}
