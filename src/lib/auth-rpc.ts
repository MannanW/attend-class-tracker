import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';

import {
  checkUsernameAvailabilityServer,
  issueRecoveryCodeForUserServer,
  acknowledgeRecoveryCodeServer,
  verifyRecoveryCodeServer,
  resetPasswordWithRecoveryCodeServer,
} from '@/server/recovery-code.server';

function makeFn<Schema extends z.ZodType, Return>(
  schema: Schema,
  handler: (data: z.infer<Schema>) => Promise<Return>,
) {
  return createServerFn({ method: 'POST' })
    .validator(schema)
    .handler(({ data }) => handler(data));
}

export const checkUsernameAvailabilityFn = makeFn(
  z.object({ username: z.string() }),
  (username) => checkUsernameAvailabilityServer(username),
);

export const issueRecoveryCodeFn = makeFn(
  z.object({ accessToken: z.string().min(1), username: z.string().min(1) }),
  (data) => issueRecoveryCodeForUserServer(data),
);

export const acknowledgeRecoveryCodeFn = makeFn(
  z.object({ accessToken: z.string().min(1) }),
  (data) => acknowledgeRecoveryCodeServer(data),
);

export const verifyRecoveryCodeFn = makeFn(
  z.object({ accessToken: z.string().min(1), recoveryCode: z.string().min(1) }),
  (data) => verifyRecoveryCodeServer(data),
);

export const resetPasswordWithRecoveryCodeFn = makeFn(
  z.object({
    accessToken: z.string().min(1),
    recoveryCode: z.string().min(1),
    newPassword: z.string().min(6),
  }),
  (data) => resetPasswordWithRecoveryCodeServer(data),
);
