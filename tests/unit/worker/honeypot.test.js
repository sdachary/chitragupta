import { describe, it, expect } from '@jest/globals';
import { isHoneypotSubmission } from '../../../public/modules/utils/honeypot.js';

describe('Honeypot filter', () => {
  it('swallows a filled hidden `website` field', () => {
    expect(isHoneypotSubmission({ website: 'http://spam.example' })).toBe(true);
    expect(isHoneypotSubmission({ website: ' ' })).toBe(true);
  });
  it('passes legit submissions through', () => {
    expect(isHoneypotSubmission({ email: 'user@example.com', password: 'secret123' })).toBe(false);
    expect(isHoneypotSubmission({ email: 'user@example.com', website: '' })).toBe(false);
  });
  it('is tolerant of non-object bodies', () => {
    expect(isHoneypotSubmission(null)).toBe(false);
    expect(isHoneypotSubmission(undefined)).toBe(false);
    expect(isHoneypotSubmission('junk')).toBe(false);
  });
});