// Creates an admin account. Public registration only creates patients, so the first admin has to be
// made here:  npm run create-admin
import bcrypt from 'bcrypt';
import readline from 'readline';
import { Writable } from 'stream';
import { z } from 'zod';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { User } from '../models/User';
import { recordAuditLog } from '../services/audit.service';

const BCRYPT_SALT_ROUNDS = 12;

const adminSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Valid email address is required')),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter')
    .regex(/[0-9]/, 'Password must contain at least one number'),
});

async function promptForDetails() {
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const rl = readline.createInterface({
    input: process.stdin,
    output,
    terminal: Boolean(process.stdin.isTTY),
  });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (label: string, isSecret = false) => {
    process.stdout.write(label);
    hidden = isSecret;
    const { value } = await lines.next();
    hidden = false;
    if (isSecret) process.stdout.write('\n');
    return value ?? '';
  };

  try {
    return {
      name: await ask('Name: '),
      email: await ask('Email: '),
      password: await ask('Password (hidden, 8+ characters with a letter and a number): ', true),
    };
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const parsed = adminSchema.safeParse(await promptForDetails());
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join('\n'));
  }
  const { name, email, password } = parsed.data;

  await connectDatabase();
  if (await User.exists({ email })) {
    throw new Error(`An account with the email ${email} already exists. Use a different email.`);
  }
  const user = await User.create({
    name,
    email,
    phone: null,
    passwordHash: await bcrypt.hash(password, BCRYPT_SALT_ROUNDS),
    role: 'ADMIN',
    status: 'ACTIVE',
    clinicId: null,
  });
  await recordAuditLog({
    actorUserId: user._id,
    actorRole: 'ADMIN',
    action: 'ADMIN_CREATED_BY_SCRIPT',
    resourceType: 'USER',
    resourceId: user._id.toString(),
  });
  console.log(`Admin account created for ${email}. You can now sign in.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDatabase());
