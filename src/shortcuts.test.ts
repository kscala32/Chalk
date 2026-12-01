import { describe, expect, it } from 'vitest';
import { shortcutCommand } from './shortcuts';
const input = { key: 's', command: true, shift: false, alt: false, composing: false };
describe('shared native and renderer shortcut routing', () => {
    it.each([['s','save'],['S','save'],['z','undo'],['n','new'],['o','open'],['1','fit'],['2','fitSelection']])('routes %s to %s', (key, command) => expect(shortcutCommand({...input,key})).toBe(command));
    it('routes shifted save and redo', () => { expect(shortcutCommand({...input,shift:true})).toBe('saveAs'); expect(shortcutCommand({...input,key:'z',shift:true})).toBe('redo'); });
    it('preserves plain input, composition and unrelated modifiers', () => { expect(shortcutCommand({...input,command:false})).toBeUndefined(); expect(shortcutCommand({...input,composing:true})).toBeUndefined(); expect(shortcutCommand({...input,alt:true})).toBeUndefined(); expect(shortcutCommand({...input,key:'n',shift:true})).toBeUndefined(); });
});
