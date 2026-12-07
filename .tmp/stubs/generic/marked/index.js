// Test-only stand-in for marked: the service suites never assert rendered markdown, only module loading.
export class Renderer {
	html() {
		return '';
	}
}

export const marked = {
	parse: (source) => (typeof source === 'string' ? source : ''),
	Renderer,
	setOptions() {},
};

export default marked;
