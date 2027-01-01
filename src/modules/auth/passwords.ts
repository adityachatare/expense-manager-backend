import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../errors.js';

// OWASP's recommended minimum for Argon2id. Old hashes keep the numbers they were made with.
const MEMORY_KIB = 19_456;
const PASSES = 2;
const PARALLELISM = 1;
const KEY_BYTES = 32;

const COMMON = new Set(
  `password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword pass1234
   12345678 123456789 1234567890 0123456789 87654321 987654321 9876543210 11223344 12341234
   123123123 147258369 qwertyui qwertyuiop qwerty12 qwerty123 qwerty1234 1qaz2wsx 1q2w3e4r
   1q2w3e4r5t q1w2e3r4 asdfghjk asdfghjkl zxcvbnm1 zxcvbnm123 abcd1234 abc12345 abcdefgh
   a1b2c3d4 iloveyou iloveyou1 welcome1 welcome123 admin123 admin1234 administrator letmein1
   letmein123 sunshine princess football baseball superman batman123 starwars trustno1 whatever
   computer internet samsung1 google123 facebook india123 india1234 india@123 bharat123
   krishna1 krishna123 sairam123 ganesh123 jaishreeram cricket123 changeme changeme123
   gharkhata gharkhata1 gharkhata123`.split(/\s+/),
);

/** The same typed password can arrive in different Unicode forms, depending on the phone. */
const normalize = (password: string) => password.normalize('NFKC');

function derive(password: string, salt: Buffer, memory: number, passes: number, lanes: number) {
  return new Promise<Buffer>((resolve, reject) => {
    const message = normalize(password);
    argon2(
      'argon2id',
      { message, nonce: salt, memory, passes, parallelism: lanes, tagLength: KEY_BYTES },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

/** Refuses passwords that are guessed first. The length is checked by the request schema. */
export function assertGoodPassword(password: string, username: string): void {
  const lower = normalize(password).toLowerCase();
  if (COMMON.has(lower) || lower === username || new Set(lower).size < 3) {
    throw new AppError('VALIDATION_ERROR', 'password: this password is too easy to guess');
  }
}

/** Format: argon2id$memory$passes$parallelism$salt$key */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, MEMORY_KIB, PASSES, PARALLELISM);
  return [
    'argon2id',
    MEMORY_KIB,
    PASSES,
    PARALLELISM,
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

let dummyHash: Promise<string> | undefined;

/** Without a stored hash it does the same work, so the time does not show that the user is unknown. */
export async function verifyPassword(password: string, stored: string | undefined) {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  const [, memory, passes, lanes, salt, key] = (stored ?? (await dummyHash)).split('$');
  const expected = Buffer.from(key!, 'base64url');
  const actual = await derive(
    password,
    Buffer.from(salt!, 'base64url'),
    Number(memory),
    Number(passes),
    Number(lanes),
  );
  return timingSafeEqual(actual, expected) && stored !== undefined;
}
