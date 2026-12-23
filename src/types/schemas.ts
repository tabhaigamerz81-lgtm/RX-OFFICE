import { z } from 'zod';
import { COLLECTIONS, type AnyRecord, type CollectionName } from './records';

// ---- Form and input schemas (shared by the forms and the data layer) ----

export const ThemeModeSchema = z.enum(['system', 'light', 'dark']);

export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour such as #2563eb');

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(60, 'Name must be 60 characters or fewer');

export const EmailSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
  z.email('Enter a valid email address'),
);

export const PasswordSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use 128 characters or fewer')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number');

export const RegisterSchema = z
  .object({
    name: DisplayNameSchema,
    email: EmailSchema,
    password: PasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, 'Enter your password'),
});

export const ForgotPasswordSchema = z.object({ email: EmailSchema });

export const ResetPasswordSchema = z
  .object({ password: PasswordSchema, confirmPassword: z.string() })
  .refine((value) => value.password === value.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const ProfileSchema = z.object({ displayName: DisplayNameSchema });

export const PreferencesSchema = z.object({
  theme: ThemeModeSchema,
  accentColor: HexColorSchema,
});

// ---- Record schemas (Section 8): base fields plus per-collection domain fields ----

const BaseRecordShape = {
  id: z.string().min(1).max(128),
  ownerId: z.string().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int().min(1),
  deletedAt: z.iso.datetime().nullable(),
  serverVersion: z.number().int().min(0),
};

const TitleField = z.string().trim().max(200);
const BodyField = z.string().max(100_000);

const DomainShapes: Record<CollectionName, Record<string, z.ZodType>> = {
  thoughts: { body: z.string().max(20_000) },
  notes: { title: TitleField, body: BodyField, pinned: z.boolean() },
  routines: { title: TitleField, description: z.string().max(2_000), active: z.boolean() },
  routine_tasks: { routineId: z.string().min(1), title: TitleField, done: z.boolean() },
  tables: { name: TitleField, columns: z.array(z.string().max(100)).max(100) },
  documents: { title: TitleField, body: BodyField },
  projects: { name: TitleField, status: z.enum(['active', 'paused', 'done']) },
  progress: { metric: TitleField, value: z.number().finite() },
  settings: { theme: ThemeModeSchema, accentColor: HexColorSchema },
  user_profiles: { displayName: DisplayNameSchema },
};

const recordSchemas = Object.fromEntries(
  COLLECTIONS.map((collection) => [
    collection,
    z.object({ ...BaseRecordShape, ...DomainShapes[collection] }),
  ]),
) as unknown as Record<CollectionName, z.ZodType>;

/** Validates a value against its collection schema. Throws a ZodError when it does not match. */
export function parseRecord(collection: CollectionName, value: unknown): AnyRecord {
  return recordSchemas[collection].parse(value) as AnyRecord;
}
