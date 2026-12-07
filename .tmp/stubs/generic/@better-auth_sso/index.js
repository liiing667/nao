// Test-only stand-in package: generated named exports plus a permissive default.
export const DiscoveryError = (...args) => ({ __stub: '@better-auth/sso/DiscoveryError', args });
export const OIDCConfig = (...args) => ({ __stub: '@better-auth/sso/OIDCConfig', args });
export const discoverOIDCConfig = (...args) => ({ __stub: '@better-auth/sso/discoverOIDCConfig', args });
export const sso = (...args) => ({ __stub: '@better-auth/sso/sso', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
