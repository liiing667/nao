import { createFileRoute } from '@tanstack/react-router';

import { AutomationRunDetailPage } from '@/components/automation-run-detail';
import { requireAutomationsEnabled } from '@/lib/route-guards';

export const Route = createFileRoute('/_sidebar-layout/automation-runs/$runId')({
	beforeLoad: async () => {
		await requireAutomationsEnabled();
	},
	component: AutomationRunRoute,
});

function AutomationRunRoute() {
	const { runId } = Route.useParams();
	return <AutomationRunDetailPage runId={runId} />;
}
