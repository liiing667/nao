import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft } from 'lucide-react';
import { isSameModel, providerLabel } from '@nao/shared/types';
import type { MessageModel } from '@nao/backend/chat';
import type { ModelFailoverRun } from '@nao/backend/model-failover';
import { LlmProviderIcon } from '@/components/ui/llm-provider-icon';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useChatId } from '@/hooks/use-chat-id';
import { trpc } from '@/main';

export function MessageModelLabel({ model, messageId }: { model: MessageModel; messageId?: string }) {
	const chatId = useChatId();
	const failoverQuery = useQuery({
		...trpc.modelFailover.getByChat.queryOptions({ chatId: chatId ?? '' }),
		enabled: Boolean(chatId),
	});
	const failover = failoverQuery.data ?? null;
	const isCurrentMessageRun = !messageId || !failover?.messageId || failover.messageId === messageId;
	const transferred =
		isCurrentMessageRun &&
		failover?.status === 'succeeded' &&
		Boolean(failover.selected) &&
		!isSameModel(failover.requested, failover.selected ?? failover.requested);

	return (
		<SimpleTooltip
			content={
				<div className='flex max-w-xs flex-col gap-1.5'>
					<MessageModelDetails model={model} />
					{transferred && failover && <FailoverAttemptDetails run={failover} />}
				</div>
			}
			side='bottom'
			align='start'
		>
			<span className='flex w-fit items-center gap-1.5 text-xs text-muted-foreground'>
				<LlmProviderIcon provider={model.provider} className='size-3' />
				{model.name}
				{transferred && (
					<span
						className='inline-flex items-center gap-0.5 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400'
						data-testid='model-failover-badge'
					>
						<ArrowRightLeft className='size-2.5' />
						Failover
					</span>
				)}
			</span>
		</SimpleTooltip>
	);
}

export function MessageModelDetails({ model }: { model: MessageModel }) {
	return (
		<span>
			{providerLabel(model.provider)} · <span className='font-mono'>{model.modelId}</span>
		</span>
	);
}

function FailoverAttemptDetails({ run }: { run: ModelFailoverRun }) {
	return (
		<div className='flex flex-col gap-1 border-t border-border pt-1.5 text-[11px]'>
			<span className='font-medium text-foreground'>Failure transfer recorded</span>
			{run.attempts.map((attempt) => (
				<span key={attempt.id} className='flex items-center justify-between gap-3 text-muted-foreground'>
					<span>
						#{attempt.sequence} {attempt.role} · {attempt.modelId}
					</span>
					<span className='capitalize'>
						{attempt.status.replace('_', ' ')}
						{attempt.cost?.totalCost != null ? ` · $${attempt.cost.totalCost.toFixed(6)}` : ''}
					</span>
				</span>
			))}
		</div>
	);
}
