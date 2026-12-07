// Test-only stand-in for culori: exact enough for hex round trips, simple otherwise.
function clamp01(value) {
	return Math.min(1, Math.max(0, value || 0));
}

function parseHex(value) {
	if (typeof value !== 'string') {
		return null;
	}
	const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
	if (!match) {
		return null;
	}
	let hex = match[1];
	if (hex.length === 3) {
		hex = hex
			.split('')
			.map((char) => char + char)
			.join('');
	}
	return {
		mode: 'rgb',
		r: parseInt(hex.slice(0, 2), 16) / 255,
		g: parseInt(hex.slice(2, 4), 16) / 255,
		b: parseInt(hex.slice(4, 6), 16) / 255,
	};
}

export function parse(value) {
	return parseHex(value);
}

export function rgb(color) {
	if (!color) {
		return undefined;
	}
	if (typeof color === 'string') {
		return parseHex(color);
	}
	return { mode: 'rgb', r: clamp01(color.r), g: clamp01(color.g), b: clamp01(color.b) };
}

export function lrgb(color) {
	const parsed = typeof color === 'string' ? parseHex(color) : rgb(color);
	if (!parsed) {
		return undefined;
	}
	const toLinear = (channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
	return { mode: 'lrgb', r: toLinear(parsed.r), g: toLinear(parsed.g), b: toLinear(parsed.b) };
}

export function oklch(color) {
	const base = typeof color === 'string' ? parseHex(color) : color;
	if (!base) {
		return undefined;
	}
	return { mode: 'oklch', l: 0.5, c: 0, h: 0, ...base };
}

export function formatHex(color) {
	if (!color) {
		return '#000000';
	}
	const channels =
		color.mode === 'lrgb' ? { r: color.r, g: color.g, b: color.b } : rgb(color) ?? { r: 0, g: 0, b: 0 };
	const toByte = (channel) => Math.round(clamp01(channel) * 255);
	const hex = [channels.r, channels.g, channels.b]
		.map((channel) => toByte(channel).toString(16).padStart(2, '0'))
		.join('');
	return `#${hex}`;
}

export function interpolate(colors) {
	const parsed = (Array.isArray(colors) ? colors : [colors]).map((color) => rgb(color) ?? { r: 0, g: 0, b: 0 });
	return (position = 0.5) => {
		const index = Math.min(parsed.length - 1, Math.max(0, Math.floor(position * (parsed.length - 1))));
		return { mode: 'rgb', ...parsed[index] };
	};
}

function relativeLuminance(color) {
	const linear = lrgb(typeof color === 'string' ? color : formatHex(color));
	if (!linear) {
		return 0;
	}
	return 0.2126 * linear.r + 0.7152 * linear.g + 0.0722 * linear.b;
}

export function wcagLuminance(color) {
	return relativeLuminance(color);
}

export function wcagContrast(left, right) {
	const lighter = Math.max(relativeLuminance(left), relativeLuminance(right)) + 0.05;
	const darker = Math.min(relativeLuminance(left), relativeLuminance(right)) + 0.05;
	return lighter / darker;
}

export function differenceEuclidean(left, right) {
	const a = rgb(left) ?? { r: 0, g: 0, b: 0 };
	const b = rgb(right) ?? { r: 0, g: 0, b: 0 };
	return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

export function clampChroma(color) {
	return typeof color === 'string' ? color : formatHex(rgb(color) ?? { r: 0, g: 0, b: 0 });
}

function identityFilter(color) {
	return typeof color === 'string' ? parseHex(color) : rgb(color);
}

export const filterDeficiencyProt = () => identityFilter;
export const filterDeficiencyDeuter = () => identityFilter;
export const filterDeficiencyTrit = () => identityFilter;

export default {
	parse,
	rgb,
	lrgb,
	oklch,
	formatHex,
	interpolate,
	wcagLuminance,
	wcagContrast,
	differenceEuclidean,
	clampChroma,
	filterDeficiencyProt,
	filterDeficiencyDeuter,
	filterDeficiencyTrit,
};
