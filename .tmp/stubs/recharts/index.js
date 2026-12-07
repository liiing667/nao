// Test-only stand-in: backend/shared tests never render these components, they only need module resolution.
import React from 'react';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function makeComponent(name) {
	const component = React.forwardRef(function RechartsStub(props, ref) {
		return React.createElement('div', { 'data-recharts-stub': name, ref, ...props });
	});
	component.displayName = name;
	return component;
}

export const Area = makeComponent('Area');
export const AreaChart = makeComponent('AreaChart');
export const Bar = makeComponent('Bar');
export const BarChart = makeComponent('BarChart');
export const CartesianGrid = makeComponent('CartesianGrid');
export const Cell = makeComponent('Cell');
export const ComposedChart = makeComponent('ComposedChart');
export const Customized = makeComponent('Customized');
export const Line = makeComponent('Line');
export const Pie = makeComponent('Pie');
export const PieChart = makeComponent('PieChart');
export const PolarAngleAxis = makeComponent('PolarAngleAxis');
export const PolarGrid = makeComponent('PolarGrid');
export const PolarRadiusAxis = makeComponent('PolarRadiusAxis');
export const Radar = makeComponent('Radar');
export const RadarChart = makeComponent('RadarChart');
export const Rectangle = makeComponent('Rectangle');
export const ReferenceLine = makeComponent('ReferenceLine');
export const Scatter = makeComponent('Scatter');
export const ScatterChart = makeComponent('ScatterChart');
export const XAxis = makeComponent('XAxis');
export const YAxis = makeComponent('YAxis');
export const Tooltip = makeComponent('Tooltip');
export const Legend = makeComponent('Legend');
export const ResponsiveContainer = makeComponent('ResponsiveContainer');

export default {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	ComposedChart,
	Customized,
	Line,
	Pie,
	PieChart,
	PolarAngleAxis,
	PolarGrid,
	PolarRadiusAxis,
	Radar,
	RadarChart,
	Rectangle,
	ReferenceLine,
	Scatter,
	ScatterChart,
	XAxis,
	YAxis,
	Tooltip,
	Legend,
	ResponsiveContainer,
};
