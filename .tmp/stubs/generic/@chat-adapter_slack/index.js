// Test-only stand-in package: generated named exports plus a permissive default.
export const SlackBlock = (...args) => ({ __stub: '@chat-adapter/slack/SlackBlock', args });
export const cardToBlockKit = (...args) => ({ __stub: '@chat-adapter/slack/cardToBlockKit', args });
export const createSlackAdapter = (...args) => ({ __stub: '@chat-adapter/slack/createSlackAdapter', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
