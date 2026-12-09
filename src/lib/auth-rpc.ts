import { createServerFn } from "@tanstack/react-start";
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
});
