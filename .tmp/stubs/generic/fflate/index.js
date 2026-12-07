// Test-only stand-in package: generated named exports plus a permissive default.
export const UnzipFileFilter = (...args) => ({ __stub: 'fflate/UnzipFileFilter', args });
export const unzipSync = (...args) => ({ __stub: 'fflate/unzipSync', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
