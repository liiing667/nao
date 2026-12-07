export type JSONSchema7 = Record<string, any>;
export type JSONValue = any;
export type ProviderMetadata = Record<string, any>;
export type LanguageModel = any;
export type LanguageModelMiddleware = any;
export type LanguageModelUsage = any;
export type ModelMessage = any;
export type SystemModelMessage = any;
export type UserModelMessage = any;
export type ContentPart = any;
export type StepResult = any;
export type PrepareStepResult = any;
export type StopCondition = any;
export type Tool = any;
export type ToolSet = any;
export type ToolChoice = any;
export type ToolCallOptions = any;
export type ToolExecutionOptions = any;
export type ToolResultPart = any;
export type ToolLoopAgent = any;
export type UIMessage = any;
export type UIMessageChunk = any;
export type UIMessagePart = any;
export type ToolUIPart = any;
export type DynamicToolUIPart = any;
export type TextStreamPart = any;
export type StreamTextResult = any;
export type StreamTextTransform = any;
export type UIMessageStreamWriter = any;
export type InferUIMessageChunk = any;
export type InferToolInput = any;
export type InferUITools = any;
export type OutputInterface = any;
export type FinishReason = any;
export type TelemetrySettings = any;
export type TranscriptionModel = any;

export function tool(definition?: any): any;
export function jsonSchema(schema?: any): any;
export function asSchema(schema?: any): any;
export const Output: any;
export function stepCountIs(maxSteps: number): any;
export function hasToolCall(step: any): boolean;
export function getToolName(part: any): string | null;
export function isToolUIPart(part: any): boolean;
export function parsePartialJson(text: string): { state: string; value: any };
export function convertToModelMessages(messages: any): any[];
export function pruneMessages(messages: any): any[];
export function wrapLanguageModel(options: any): any;
export function generateText(...args: any[]): Promise<any>;
export function streamText(...args: any[]): Promise<any>;
export function experimental_transcribe(...args: any[]): Promise<any>;
export function readUIMessageStream(...args: any[]): AsyncGenerator<any>;
export function createUIMessageStream(): any;
export class JsonToSseTransformStream extends TransformStream<any, any> {}
export const UI_MESSAGE_STREAM_HEADERS: Record<string, string>;
export class APICallError extends Error {
	constructor(message?: string, options?: any);
}
export class RetryError extends Error {}
export class NoObjectGeneratedError extends Error {}
