import { describe, expect, it } from 'vitest';
import { credentialsText, isUsername, loginEmail } from './staffLogin';

describe('staff login', () => {
  it('maps a username to its login address and leaves emails alone', () => {
    expect(loginEmail(' Ravi.Lion ')).toBe('ravi.lion@staff.xelorsoft.com');
    expect(loginEmail(' owner@gmail.com ')).toBe('owner@gmail.com');
    expect(isUsername('ravi.lion')).toBe(true);
    expect(isUsername('owner@gmail.com')).toBe(false);
    expect(isUsername('  ')).toBe(false);
  });
  const c = { username: 'ravi.lion', password: 'k7Qm-x3Fp', name: 'Ravi Kumar', phone: '+919876522222', role: 'reception' as const };
  it('writes the WhatsApp message with everything needed to sign in', () => {
    const en = credentialsText('en', c, 'Lion Fitness', 'https://gym.xelorsoft.com/login?u=ravi.lion');
    expect(en).toContain('Hi Ravi,');
    expect(en).toContain('as Reception');
    expect(en).toContain('Username: ravi.lion');
    expect(en).toContain('Password: k7Qm-x3Fp');
    expect(en).toContain('https://gym.xelorsoft.com/login?u=ravi.lion');
    const ml = credentialsText('ml', c, 'Lion Fitness', 'https://gym.xelorsoft.com/login', true);
    expect(ml).toContain('പാസ്‌വേഡ് മാറ്റി');
    expect(ml).toContain('Password: k7Qm-x3Fp');
  });
});
