// Test-only stand-in package: generated named exports plus a permissive default.
export const Runtime = (...args) => ({ __stub: 'mcporter/Runtime', args });
export const ServerDefinition = (...args) => ({ __stub: 'mcporter/ServerDefinition', args });
export const createRuntime = (...args) => ({ __stub: 'mcporter/createRuntime', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
