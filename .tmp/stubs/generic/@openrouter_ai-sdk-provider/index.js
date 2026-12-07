// Test-only stand-in package: generated named exports plus a permissive default.
export const LanguageModelV3 = (...args) => ({ __stub: '@openrouter/ai-sdk-provider/LanguageModelV3', args });
export const OpenRouterProviderOptions = (...args) => ({ __stub: '@openrouter/ai-sdk-provider/OpenRouterProviderOptions', args });
export const createOpenRouter = (...args) => ({ __stub: '@openrouter/ai-sdk-provider/createOpenRouter', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
