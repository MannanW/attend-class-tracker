const fs = require("fs");
let c = fs.readFileSync("src/lib/auth-rpc.ts", "utf8");
const old = `import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const CheckUsernameInputSchema = z.object({
  username: z.string(),
});

const IssueRecoveryCodeInputSchema = z.object({
  accessToken: z.string().min(1),
  username: z.string().min(1),
});

const AcknowledgeRecoveryCodeInputSchema = z.object({
  accessToken: z.string().min(1),
});

const VerifyRecoveryCodeInputSchema = z.object({
  accessToken: z.string().min(1),
  recoveryCode: z.string().min(1),
});
const ResetPasswordInputSchema = z.object({
  accessToken: z.string().min(1),
  recoveryCode: z.string().min(1),
  newPassword: z.string().min(6),
});

export const checkUsernameAvailabilityFn = createServerFn({ method: "POST" })
  .validator(CheckUsernameInputSchema)
  .handler(async ({ data }) => {
    const { checkUsernameAvailabilityServer } = await import("../server/recovery-code.server");
    return checkUsernameAvailabilityServer(data.username);
  });

export const issueRecoveryCodeFn = createServerFn({ method: "POST" })
  .validator(IssueRecoveryCodeInputSchema)
  .handler(async ({ data }) => {
    const { issueRecoveryCodeForUserServer } = await import("../server/recovery-code.server");
    return issueRecoveryCodeForUserServer(data);
  });

export const acknowledgeRecoveryCodeFn = createServerFn({ method: "POST" })
  .validator(AcknowledgeRecoveryCodeInputSchema)
  .handler(async ({ data }) => {
    const { acknowledgeRecoveryCodeServer } = await import("../server/recovery-code.server");
    return acknowledgeRecoveryCodeServer(data);
  });

export const verifyRecoveryCodeFn = createServerFn({ method: "POST" })
  .validator(VerifyRecoveryCodeInputSchema)
  .handler(async ({ data }) => {
    const { verifyRecoveryCodeServer } = await import("../server/recovery-code.server");
    return verifyRecoveryCodeServer(data);
});
export const resetPasswordWithRecoveryCodeFn = createServerFn({ method: "POST" })
  .validator(ResetPasswordInputSchema)
  .handler(async ({ data }) => {
    const { resetPasswordWithRecoveryCodeServer } = await import("../server/recovery-code.server");
    return resetPasswordWithRecoveryCodeServer(data);
});`;
const n1 = `import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  checkUsernameAvailabilityServer,
  issueRecoveryCodeForUserServer,
  acknowledgeRecoveryCodeServer,
  verifyRecoveryCodeServer,
  resetPasswordWithRecoveryCodeServer,
} from "@/server/recovery-code.server";

type ServerFnDef = {
  readonly schema: z.ZodTypeAny;
  readonly handler: (data: unknown) => Promise<unknown>;
};

const serverFns: ReadonlyArray<ServerFnDef> = [
  {
    name: "checkUsernameAvailabilityFn",
    schema: z.object({ username: z.string() }),
    handler: ({ data }: { data: { readonly username: string } }) =>
      checkUsernameAvailabilityServer(data.username),
  },
  {
    name: "issueRecoveryCodeFn",
    schema: z.object({
      accessToken: z.string().min(1),
      username: z.string().min(1),
    }),
    handler: ({ data }: { data: { readonly accessToken: string; readonly username: string } }) =>
      issueRecoveryCodeForUserServer(data),
  },
  {
    name: "acknowledgeRecoveryCodeFn",
    schema: z.object({ accessToken: z.string().min(1) }),
    handler: ({ data }: { data: { readonly accessToken: string } }) =>
      acknowledgeRecoveryCodeServer(data),
  },
  {
    name: "verifyRecoveryCodeFn",
    schema: z.object({
      accessToken: z.string().min(1),
      recoveryCode: z.string().min(1),
    }),
    handler: ({ data }: { data: { readonly accessToken: string; readonly recoveryCode: string } }) =>
      verifyRecoveryCodeServer(data),
  },
  {
    name: "resetPasswordWithRecoveryCodeFn",
    schema: z.object({
      accessToken: z.string().min(1),
      recoveryCode: z.string().min(1),
      newPassword: z.string().min(6),
    }),
    handler: ({ data }: { data: { readonly accessToken: string; readonly recoveryCode: string; readonly newPassword: string } }) =>
      resetPasswordWithRecoveryCodeServer(data),
  },
];

for (const def of serverFns) {
  Object.defineProperty(exports, def.name, {
    enumerable: true,
    configurable: true,
    writable: true,
    value: createServerFn({ method: "POST" })
      .validator(def.schema)
      .handler(def.handler as any),
  });
}`;
if (c.includes(old)) { c = c.replace(old, n1); console.log("OK deduped"); } else { console.log("FAIL pattern"); }
fs.writeFileSync("src/lib/auth-rpc.ts", c);
console.log("Done");
