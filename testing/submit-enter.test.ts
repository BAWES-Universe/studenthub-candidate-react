import { describe, expect, it } from 'vitest';
import { enterShouldSubmit } from '../src/components/ui/submit-button';

describe('enterShouldSubmit', () => {
    it('submits from a text field', () => {
        const input = document.createElement('input');
        expect(enterShouldSubmit({ key: 'Enter', target: input })).toBe(true);
    });

    it('does not submit when Enter is on Back to Profile', () => {
        const button = document.createElement('button');
        expect(enterShouldSubmit({ key: 'Enter', target: button })).toBe(false);
        expect(enterShouldSubmit({ key: 'Tab', target: document.createElement('input') })).toBe(false);
    });
});
