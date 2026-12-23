import { describe, expect, it } from 'vitest';
import { EmailSchema, PasswordSchema, RegisterSchema, parseRecord } from './schemas';

describe('input schemas', () => {
  it('trims and lower-cases email addresses', () => {
    expect(EmailSchema.parse('  Ada@Example.COM ')).toBe('ada@example.com');
  });

  it('requires a letter and a number, at least 8 characters', () => {
    expect(PasswordSchema.safeParse('short1').success).toBe(false);
    expect(PasswordSchema.safeParse('onlyletters').success).toBe(false);
    expect(PasswordSchema.safeParse('12345678').success).toBe(false);
    expect(PasswordSchema.safeParse('abcdefg1').success).toBe(true);
  });

  it('reports a mismatched confirmation on the confirm field', () => {
    const result = RegisterSchema.safeParse({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      password: 'abcdefg1',
      confirmPassword: 'abcdefg2',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['confirmPassword']);
  });
});

describe('record schemas', () => {
  const base = {
    id: 'note-1',
    ownerId: 'user-1',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    version: 1,
    deletedAt: null,
    serverVersion: 0,
  };

  it('accepts a valid record', () => {
    expect(parseRecord('notes', { ...base, title: 'Plan', body: '', pinned: false }).id).toBe('note-1');
  });

  it('rejects a record without an owner', () => {
    const { ownerId: _ownerId, ...withoutOwner } = base;
    expect(() => parseRecord('notes', { ...withoutOwner, title: 'Plan', body: '', pinned: false })).toThrow();
  });

  it('rejects a version below 1 and a non-ISO timestamp', () => {
    expect(() => parseRecord('notes', { ...base, version: 0, title: 'a', body: '', pinned: false })).toThrow();
    expect(() =>
      parseRecord('notes', { ...base, createdAt: 'yesterday', title: 'a', body: '', pinned: false }),
    ).toThrow();
  });
});
