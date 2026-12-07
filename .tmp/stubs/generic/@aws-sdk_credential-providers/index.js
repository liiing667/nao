const handler = {
	get(target, property) {
		if (property === '__esModule') return true;
		if (property === 'default') return target;
		if (property === 'then') return undefined;
		target[property] ??= (...args) => {
			const value = args[0];
			return typeof value === 'function' ? value() : value ?? target;
		};
		return target[property];
	},
};
const stub = new Proxy({}, handler);
export default stub;
