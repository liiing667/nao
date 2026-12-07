// Test-only stand-in for the `ai` SDK. The backend service tests mock the model layer; these exports only need to
// exist and behave predictably when imported.

export function tool(definition) {
	return { ...definition, __tool: true };
}

export function jsonSchema(schema) {
	return { json: schema ?? {} };
}

export function asSchema(schema) {
	return { json: schema ?? {} };
}

export const Output = {
	object: (config) => ({ kind: 'object', ...config }),
};

export function stepCountIs(maxSteps) {
	return async ({ stepCount }) => stepCount >= maxSteps;
}

export function hasToolCall(step) {
	return Array.isArray(step?.toolCalls) && step.toolCalls.length > 0;
}

export function getToolName(part) {
	return part?.toolName ?? null;
}

export function isToolUIPart(part) {
	return Boolean(part && typeof part === 'object' && 'type' in part);
}

export function parsePartialJson(text) {
	if (typeof text !== 'string' || text.trim() === '') {
		return { state: 'undefined-json', value: undefined };
	}
	try {
		return { state: 'successful-json', value: JSON.parse(text) };
	} catch {
		return { state: 'repaired-json', value: undefined };
	}
}

export function convertToModelMessages(messages) {
	return Array.isArray(messages) ? messages : [];
}

export function pruneMessages(messages) {
	return Array.isArray(messages) ? [...messages] : [];
}

export function wrapLanguageModel(options) {
	return { __wrapped: true, ...options };
}

export async function generateText() {
	throw new Error('generateText is not implemented in the test stub of the ai SDK.');
}

export async function streamText() {
	throw new Error('streamText is not implemented in the test stub of the ai SDK.');
}

export async function experimental_transcribe() {
	throw new Error('experimental_transcribe is not implemented in the test stub of the ai SDK.');
}

export async function* readUIMessageStream() {
	return;
}

export function createUIMessageStream() {
	return {
		writer: { write() {}, merge() {}, close() {} },
		pipeline: new ReadableStream(),
	};
}

export class JsonToSseTransformStream extends TransformStream {
	constructor() {
		super({
			transform(chunk, controller) {
				controller.enqueue(chunk);
			},
		});
	}
}

export const UI_MESSAGE_STREAM_HEADERS = {
	'content-type': 'text/event-stream',
	'x-vercel-ai-ui-message-stream': 'v1',
};

export class APICallError extends Error {
constructor(message, options = {}) {
		super(message);
		this.name = 'APICallError';
		Object.assign(this, options);
	}
}

export class RetryError extends Error {
	constructor(message = 'Retry failed') {
		super(message);
		this.name = 'RetryError';
	}
}

export class NoObjectGeneratedError extends Error {
	constructor(message = 'No object generated') {
		super(message);
		this.name = 'NoObjectGeneratedError';
	}
}

export default {
	tool,
	jsonSchema,
	asSchema,
	Output,
	stepCountIs,
	hasToolCall,
	getToolName,
	isToolUIPart,
	parsePartialJson,
	convertToModelMessages,
	pruneMessages,
	wrapLanguageModel,
	generateText,
	streamText,
	experimental_transcribe,
	readUIMessageStream,
	createUIMessageStream,
	JsonToSseTransformStream,
	UI_MESSAGE_STREAM_HEADERS,
	APICallError,
	RetryError,
	NoObjectGeneratedError,
};
