export interface Rgb {
	mode: 'rgb';
	r: number;
	g: number;
	b: number;
}
export function parse(value: string): Rgb | undefined;
export function rgb(color: unknown): Rgb | undefined;
export function lrgb(color: unknown): { mode: 'lrgb'; r: number; g: number; b: number } | undefined;
export function oklch(color: unknown): Record<string, number> | undefined;
export function formatHex(color: unknown): string;
export function interpolate(colors: unknown): (position?: number) => Rgb;
export function wcagLuminance(color: unknown): number;
export function wcagContrast(left: unknown, right: unknown): number;
export function differenceEuclidean(left: unknown, right: unknown): number;
export function clampChroma(color: unknown, mode?: string): Record<string, number>;
export function filterDeficiencyProt(severity?: number): (color: unknown) => Rgb | undefined;
export function filterDeficiencyDeuter(severity?: number): (color: unknown) => Rgb | undefined;
export function filterDeficiencyTrit(severity?: number): (color: unknown) => Rgb | undefined;
