import { describe, expect, it } from 'vitest';
import { createQueryIdRemap, remapQueryIdsInText, remapQueryIdKeys, remapQueryIdsInFiles } from '../../apps/backend/src/utils/story-copy-remap';
describe('edge cases', () => {
	it('handles stories without any query id', () => {
		const remap = createQueryIdRemap([]);
		expect(remap.size).toBe(0);
		const code = '# Just prose\nNo blocks here.';
		expect(remapQueryIdsInText(code, remap)).toBe(code);
		expect(remapQueryIdKeys({ narrative: { x: 1 } }, remap)).toEqual({ narrative: { x: 1 } });
		expect(remapQueryIdsInFiles([{ path: 'a.jsx', content: 'static' }], remap)).toEqual([
			{ path: 'a.jsx', content: 'static' },
		]);
	});
	it('never rewrites the query_id attribute even when adjacent', () => {
		const remap = createQueryIdRemap(['query_real']);
		const out = remapQueryIdsInText('<chart query_id="query_real" />', remap);
		expect(out).toContain('query_id=');
		expect(out).not.toContain('query_real');
	});
});
