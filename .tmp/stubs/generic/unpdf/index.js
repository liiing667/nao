// Test-only stand-in package: generated named exports plus a permissive default.
export const extractText = (...args) => ({ __stub: 'unpdf/extractText', args });
export const getDocumentProxy = (...args) => ({ __stub: 'unpdf/getDocumentProxy', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
