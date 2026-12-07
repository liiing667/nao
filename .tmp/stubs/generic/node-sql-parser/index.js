// Test-only stand-in package: generated named exports plus a permissive default.
export const AST = (...args) => ({ __stub: 'node-sql-parser/AST', args });
export const Option = (...args) => ({ __stub: 'node-sql-parser/Option', args });
export const Parser = (...args) => ({ __stub: 'node-sql-parser/Parser', args });
const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };
const stub = new Proxy({}, handler);
export default stub;
