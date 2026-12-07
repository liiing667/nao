// Test-only stand-in package: generated named exports plus a permissive default.
export const DiscordAdapter = (...args) => ({ __stub: '@chat-adapter/discord/DiscordAdapter', args });
export const DiscordFormatConverter = (...args) => ({ __stub: '@chat-adapter/discord/DiscordFormatConverter', args });
export const cardToDiscordPayload = (...args) => ({ __stub: '@chat-adapter/discord/cardToDiscordPayload', args });
export const createDiscordAdapter = (...args) => ({ __stub: '@chat-adapter/discord/createDiscordAdapter', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
