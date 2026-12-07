export class Renderer {
	html(): string;
	[method: string]: any;
}
export const marked: {
	parse(source: string, options?: Record<string, unknown>): string;
	Renderer: typeof Renderer;
	setOptions(options?: Record<string, unknown>): void;
};
export default typeof marked;
