// Test-only stand-in package: generated named exports plus a permissive default.
export const OllamaChatProviderOptions = (...args) => ({ __stub: 'ai-sdk-ollama/OllamaChatProviderOptions', args });
export const createOllama = (...args) => ({ __stub: 'ai-sdk-ollama/createOllama', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
