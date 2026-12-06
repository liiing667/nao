import { Fragment } from 'react';

import { Block, Code, List, ListItem, renderToMarkdown, Span, Title } from '../../lib/markdown';
import {
	type AutomationIntegrationToolName,
	getAutomationIntegrationToolDescriptions,
	getAutomationIntegrationToolNames,
} from '../../services/automation-tools';
import type {
	AutomationIntegrationConfig,
	AutomationRunRecoveryStepSummary,
	AutomationTriggerEvent,
} from '../../types/automation';
import { AutomationTriggerEventSection } from './automation-trigger-event-prompt';

type AutomationRunPromptProps = {
	prompt: string;
	integrations: AutomationIntegrationConfig;
	userEmail: string;
	triggerEvent?: AutomationTriggerEvent;
};

export function renderAutomationRunPrompt(props: AutomationRunPromptProps): string {
	return renderToMarkdown(<AutomationRunPrompt {...props} />);
}

export function renderAutomationRunRecoveryPrompt(input: {
	retryCount: number;
	steps: AutomationRunRecoveryStepSummary[];
}): string {
	return renderToMarkdown(<AutomationRunRecoveryPrompt {...input} />);
}

function AutomationRunRecoveryPrompt({
	retryCount,
	steps,
}: {
	retryCount: number;
	steps: AutomationRunRecoveryStepSummary[];
}) {
	const completedSteps = steps.filter((step) => step.status === 'succeeded' || step.status === 'revoked');
	const unfinishedSteps = steps.filter(
		(step) =>
			step.status === 'pending' ||
			step.status === 'running' ||
			step.status === 'failed' ||
			step.status === 'cancelled',
	);

	return (
		<Block>
			<Title>Automation run recovery</Title>
			<Span>
				This is recovery attempt {retryCount}. The run database already recorded the following steps and
				external results. Treat successful external effects as committed: reuse their ids and do not create
				another story, issue, message, email, or notification for them. Continue only with the unfinished work.
			</Span>
			<List>
				{completedSteps.map((step) => (
					<ListItem key={step.id}>
						<Code>{step.toolName ?? step.kind}</Code> succeeded
						{step.destination ? ` for ${step.destination}` : ''}
						{step.externalId ? ` (external reference: ${step.externalId})` : ''}.
					</ListItem>
				))}
				{unfinishedSteps.map((step) => (
					<ListItem key={step.id}>
						<Code>{step.toolName ?? step.kind}</Code> is {step.status}
						{step.errorMessage ? `: ${step.errorMessage}` : ''}. Retry or complete only this unfinished
						step.
					</ListItem>
				))}
				{steps.length === 0 && (
					<ListItem>No prior step records were found; continue from the original prompt.</ListItem>
				)}
			</List>
			<Span>
				After the remaining work is complete, summarize the run and list every delivery that exists in the
				checkpoint. If a required outbound tool was already completed successfully, do not call it again.
			</Span>
		</Block>
	);
}

function AutomationRunPrompt({ prompt, integrations, userEmail, triggerEvent }: AutomationRunPromptProps) {
	const requiredTools = getAutomationIntegrationToolNames(integrations);

	return (
		<Block>
			<Span>[Automation run]</Span>
			<Span>
				This is an automation run, not an interactive chat. There is NO human reading the chat output. The only
				way for your work to reach a human is by calling one of the outbound tools listed below. Nonetheless the
				automation will be added in a feed with all the other automation runs so output a 2-3 well formatted
				(use markdown) sentences to summarize the result, the run and the tools used.
			</Span>

			<Title>Requesting user</Title>
			<Span>
				This automation is running on behalf of {userEmail}. If the prompt refers to &quot;me&quot;, &quot;my
				email&quot;, &quot;the user&quot;, or the requester as an email recipient, use this email address.
			</Span>

			<Title>Outbound tools available for this run</Title>
			<AutomationIntegrationsList integrations={integrations} />

			{integrations.slack?.enabled ? <SlackThreadingGuidance /> : null}

			<Title>Required behaviour</Title>
			<List ordered>
				<ListItem>
					Call <Code>get_automation_run_history</Code> if you need to see previous runs, and focus on what is
					new since then.
				</ListItem>
				<ListItem>
					Investigate the request below using the data tools (execute_sql, list, read, search, MCP tools,
					etc.).
				</ListItem>
				<ListItem>Compose the report or content that should be delivered.</ListItem>
				{requiredTools.length > 0 ? (
					<ListItem>
						You MUST call <FormattedToolList tools={requiredTools} /> to actually deliver the result. Do NOT
						just describe what you would send - call the tool with the real payload. Calling these tools is
						the success criterion of the run.
					</ListItem>
				) : (
					<ListItem>Return the result as your final assistant text response.</ListItem>
				)}
				<ListItem>Do NOT call suggest_follow_ups; this run has no human follow-up.</ListItem>
			</List>

			{triggerEvent ? <AutomationTriggerEventSection event={triggerEvent} /> : null}

			<Title>Automation prompt</Title>
			<Span>{prompt}</Span>
		</Block>
	);
}

function SlackThreadingGuidance() {
	return (
		<Fragment>
			<Title>Slack posting structure</Title>
			<Span>
				To keep the channel uncluttered, do NOT post the whole report as more than one top-level channel
				message. Especially if the message is longer than 1000 characters. Instead, structure the Slack delivery
				as a thread:
			</Span>
			<List ordered>
				<ListItem>
					Call <Code>send_automation_slack_message</Code> once with a short, descriptive headline only (e.g.
					&quot;Weekly Commercial Performance Update Report: see thread&quot;) and no <Code>thread_id</Code>.
					This becomes the single channel message and starts the thread.
				</ListItem>
				<ListItem>
					Read the <Code>threadId</Code> returned by that call and post the full report by calling{' '}
					<Code>send_automation_slack_message</Code> again with that value as <Code>thread_id</Code>. All
					report content (and any follow-up parts) must go into the thread, never the channel.
				</ListItem>
				<ListItem>
					Reuse the same <Code>thread_id</Code> for every additional message so the entire report stays in one
					thread. Charts and stories are uploaded into the thread automatically.
				</ListItem>
			</List>
		</Fragment>
	);
}

function AutomationIntegrationsList({ integrations }: { integrations: AutomationIntegrationConfig }) {
	const toolDescriptions = getAutomationIntegrationToolDescriptions(integrations);

	if (toolDescriptions.length === 0) {
		return (
			<Span>
				No outbound integrations are configured. In this case, just produce the requested analysis as your final
				text.
			</Span>
		);
	}

	return (
		<List>
			{toolDescriptions.map((tool) => (
				<ListItem key={tool.name}>
					<Code>{tool.name}</Code> - {tool.description}
				</ListItem>
			))}
		</List>
	);
}

function FormattedToolList({ tools }: { tools: AutomationIntegrationToolName[] }) {
	if (tools.length === 1) {
		return <Code>{tools[0]}</Code>;
	}

	const lastTool = tools[tools.length - 1];
	const leadingTools = tools.slice(0, -1);

	return (
		<Span>
			{leadingTools.map((tool, index) => (
				<Fragment key={tool}>
					{index > 0 ? ', ' : ''}
					<Code>{tool}</Code>
				</Fragment>
			))}{' '}
			and <Code>{lastTool}</Code>
		</Span>
	);
}
