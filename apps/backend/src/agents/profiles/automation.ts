import type { DBAutomation } from '../../db/abstractSchema';
import type { AgentTools } from '../../types/chat';
import { hasNaoInternalMcpTools } from '../../services/nao-internal-mcp';
import { getTools } from '../tools';
import type { AgentProfile } from './types';

const AUTOMATION_STEP_BUDGET = 20;

export type AutomationToolInstrumenter = (tools: AgentTools) => AgentTools;

/** Runs an automation prompt unattended and delivers the answer through the automation's integration tools. */
export function automationAgent(
	automation: Pick<DBAutomation, 'mcpEnabled' | 'mcpServers'>,
	integrationTools: Record<string, unknown>,
	options: { instrumentTools?: AutomationToolInstrumenter } = {},
): AgentProfile {
	return {
		source: 'automation',
		mcpServers: automation.mcpServers,
		tools: ({ agentSettings, toolContext, webTools }) => {
			const tools = getTools(
				agentSettings,
				{ ...(webTools ?? {}), ...integrationTools },
				{
					mcpEnabled: automation.mcpEnabled,
					mcpServers: automation.mcpServers,
					mcpAccess: toolContext.mcpAccess,
					naoInternalMcp: hasNaoInternalMcpTools(toolContext),
					excludeFollowUps: true,
					semanticLayerMode: toolContext.semanticLayerMode,
				},
			);
			return options.instrumentTools ? options.instrumentTools(tools as AgentTools) : (tools as AgentTools);
		},
		supportsCustomCharts: false,
		maxSteps: AUTOMATION_STEP_BUDGET,
		usageCategory: 'automation',
	};
}
