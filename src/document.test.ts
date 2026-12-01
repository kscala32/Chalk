import { describe, it, expect } from 'vitest';
import { validateBoard } from './document';
const shape = { id: 'a', type: 'rectangle', x: 0, y: 0, width: 100, height: 100 };
const board = () => ({ formatVersion: 1, boardId: 'synthetic', elements: [{ ...shape }] });
describe('Milestone 0 document boundary', () => {
    it('accepts a versioned scene', () => expect(validateBoard(board())).toEqual(board()));
    it('preserves element IDs and frame references', () => { const b = board(); b.elements.push({ ...shape, id: 'frame', type: 'frame' }); (b.elements[0] as any).frameId = 'frame'; expect(validateBoard(b).elements[0].id).toBe('a'); });
    it('rejects newer versions', () => expect(() => validateBoard({ ...board(), formatVersion: 2 })).toThrow());
    it('rejects duplicate IDs', () => expect(() => validateBoard({ ...board(), elements: [shape, shape] })).toThrow());
    it('rejects invalid coordinates', () => expect(() => validateBoard({ ...board(), elements: [{ ...shape, x: Infinity }] })).toThrow());
    it('rejects negative dimensions', () => expect(() => validateBoard({ ...board(), elements: [{ ...shape, width: -1 }] })).toThrow());
    it('rejects missing bindings', () => expect(() => validateBoard({ ...board(), elements: [{ ...shape, startBinding: { elementId: 'missing' } }] })).toThrow());
    it('rejects cyclic frame membership', () => expect(() => validateBoard({ ...board(), elements: [{ ...shape, id: 'a', type: 'frame', frameId: 'b' }, { ...shape, id: 'b', type: 'frame', frameId: 'a' }] })).toThrow('Cyclic'));

});
