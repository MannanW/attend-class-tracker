import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { compare, hash } from "bcryptjs";
import { z } from "zod";

import {
  isValidUsername,
  normalizeUsername,
  usernameToInternalEmail,
} from "@/lib/domain";

import { formatError } from "@/lib/utils";

import {
  createSupabaseServerAnonClient,
  createSupabaseAdminClient,
} from "./supabase-admin.server";

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BCRYPT_ROUNDS = 10;
const RecoveryErrorSchema = z.object({ message: z.string() });
const ProfileLookupResponseSchema = z.object({
  data: z.object({ id: z.uuid() }).nullable(),
  error: RecoveryErrorSchema.nullable(),
});
const RecoveryCodeLookupResponseSchema = z.object({
  data: z.object({ user_id: z.uuid(), code_hash: z.string().nullable() }).nullable(),
  error: RecoveryErrorSchema.nullable(),
});
const RecoveryRotationResponseSchema = z.object({
  data: z.boolean().nullable(),
  error: RecoveryErrorSchema.nullable(),
});

export function generateRecoveryCode(): string {
  const bytes = randomBytes(12);
  const chars: Array<string> = [];
  for (const byte of bytes) {
    const index = byte % RECOVERY_ALPHABET.length;
    const ch = RECOVERY_ALPHABET.charAt(index);
    chars.push(ch);
  }
  const raw = chars.join("");
  return `ATTEND-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function hashRecoveryCodeServerSide(code: string): Promise<string> {
  return hash(code, BCRYPT_ROUNDS);
}

export type UsernameAvailabilityResult = {
  readonly valid: boolean;
  readonly available: boolean;
  readonly configured: boolean;
};

export async function checkUsernameAvailabilityServer(
  rawUsername: string,
): Promise<UsernameAvailabilityResult> {
  const normalized = normalizeUsername(rawUsername);
  if (!isValidUsername(normalized)) {
    return { valid: false, available: false, configured: true };
  }

  const anonClient = createSupabaseServerAnonClient();
  if (anonClient === null) {
    return { valid: true, available: false, configured: false };
  }

  const rpcResponse = await anonClient.rpc("is_username_available", {
    candidate: normalized,
  });
  if (rpcResponse.error !== null) {
    throw new Error(`Failed to check username availability: ${formatError(rpcResponse.error)}`);
  }
  return {
    valid: true,
    available: rpcResponse.data === true,
    configured: true,
  };
}

export async function issueRecoveryCodeForUserServer(params: {
  readonly accessToken: string;
  readonly username: string;
}): Promise<{ readonly recoveryCode: string }> {
  const normalizedUsername = normalizeUsername(params.username);
  const expectedEmail = usernameToInternalEmail(normalizedUsername);

  const adminClient = createSupabaseAdminClient();
  if (adminClient === null) {
    throw new Error(
      "Server-side recovery code storage requires SUPABASE_SERVICE_ROLE_KEY in the server environment.",
    );
  }

  const { data: userData, error: userError } = await adminClient.auth.getUser(params.accessToken);
  if (userError !== null || userData.user === null) {
    throw new Error("Invalid or expired session while issuing recovery code.");
  }

  const user = userData.user;
  if ((user.email ?? "").toLowerCase() !== expectedEmail) {
    throw new Error("Session identity does not match the requested username.");
  }

  const { error: profileError } = await adminClient.from("profiles").upsert(
    {
      id: user.id,
      username: normalizedUsername,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (profileError !== null) {
    throw new Error(`Could not initialize user profile: ${formatError(profileError)}`);
  }

  const { data: existingCodeRow, error: existingCodeError } = await adminClient
    .from("recovery_codes")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existingCodeError !== null) {
    throw new Error(`Could not check recovery code state: ${formatError(existingCodeError)}`);
  }
  if (existingCodeRow !== null) {
    throw new Error("A one-time recovery code has already been issued for this account.");
  }

  const recoveryCode = generateRecoveryCode();
  const codeHash = await hashRecoveryCodeServerSide(recoveryCode);

  const { error: insertError } = await adminClient.from("recovery_codes").insert({
    user_id: user.id,
    code_hash: codeHash,
  });
  if (insertError !== null) {
    throw new Error(`Could not store recovery code hash: ${formatError(insertError)}`);
  }

  return { recoveryCode };
}

export async function acknowledgeRecoveryCodeServer(params: {
  readonly accessToken: string;
}): Promise<{ readonly acknowledged: boolean }> {
  const adminClient = createSupabaseAdminClient();
  if (adminClient === null) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required on the server.");
  }

  const { data: userData, error: userError } = await adminClient.auth.getUser(params.accessToken);
  if (userError !== null || userData.user === null) {
    throw new Error("Invalid or expired session.");
  }

  const { error } = await adminClient
    .from("recovery_codes")
    .update({ acknowledged_at: new Date().toISOString() })
    .eq("user_id", userData.user.id);

  if (error !== null) {
    throw new Error(`Could not record recovery code acknowledgment: ${formatError(error)}`);
  }

  return { acknowledged: true };
}

/**
 * Verifies a one-time recovery code against the stored server-side hash.
 * Does not expose the hash to the client.
 */
export type VerifyRecoveryCodeResult = {
  readonly valid: boolean;
};

type RecoveryVerification = {
  readonly userId: string;
  readonly codeHash: string;
};

async function verifyRecoveryCodeDetails(
  adminClient: SupabaseClient,
  params: {
    readonly username: string;
    readonly recoveryCode: string;
  },
): Promise<RecoveryVerification | null> {
  const normalizedUsername = normalizeUsername(params.username);
  if (!isValidUsername(normalizedUsername)) {
    return null;
  }
  const profileResponse = ProfileLookupResponseSchema.parse(await adminClient
    .from("profiles")
    .select("id")
    .eq("username", normalizedUsername)
    .maybeSingle());
  if (profileResponse.error !== null) {
    throw new Error(`Could not verify recovery code: ${formatError(profileResponse.error)}`);
  }
  const profile = profileResponse.data;
  if (profile === null) {
    return null;
  }
  const codeResponse = RecoveryCodeLookupResponseSchema.parse(await adminClient
    .from("recovery_codes")
    .select("user_id, code_hash")
    .eq("user_id", profile.id)
    .maybeSingle());
  if (codeResponse.error !== null) {
    throw new Error(`Could not verify recovery code: ${formatError(codeResponse.error)}`);
  }
  const codeRow = codeResponse.data;
  if (codeRow === null || codeRow.code_hash === null) {
    return null;
  }
  const codeHash = codeRow.code_hash;
  const isValid = await compare(params.recoveryCode.trim().toUpperCase(), codeHash);
  return isValid ? { userId: profile.id, codeHash } : null;
}

export async function verifyRecoveryCodeServer(params: {
  readonly username: string;
  readonly recoveryCode: string;
}): Promise<VerifyRecoveryCodeResult> {
  const adminClient = createSupabaseAdminClient();
  if (adminClient === null) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required on the server.");
  }
  const verification = await verifyRecoveryCodeDetails(adminClient, params);
  return { valid: verification !== null };
}
/**
 * Resets the user password using a verified one-time recovery code.
 * Invalidates (rotates) the used recovery code so it cannot be reused.
 *
 * @param params - The username, one-time code, and new password.
 * @param params.recoveryCode - The one-time recovery code.
 * @param params.newPassword - The new password to set.
 * @returns Whether the password was reset successfully.
 */
export async function resetPasswordWithRecoveryCodeServer(params: {
  readonly username: string;
  readonly recoveryCode: string;
  readonly newPassword: string;
}): Promise<{ readonly reset: boolean }> {
  const adminClient = createSupabaseAdminClient();
  if (adminClient === null) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required on the server.");
  }
  if (params.newPassword.length < 6) {
    throw new Error("Password must be at least 6 characters.");
  }
  const verification = await verifyRecoveryCodeDetails(adminClient, params);
  if (verification === null) {
    throw new Error("Invalid or expired recovery code.");
  }
  const replacementHash = await hashRecoveryCodeServerSide(generateRecoveryCode());
  const rotateResponse = RecoveryRotationResponseSchema.parse(await adminClient.rpc("rotate_recovery_code_for_reset", {
    p_user_id: verification.userId,
    p_expected_hash: verification.codeHash,
    p_replacement_hash: replacementHash,
  }));
  if (rotateResponse.error !== null) {
    throw new Error(`Could not invalidate recovery code: ${formatError(rotateResponse.error)}`);
  }
  if (rotateResponse.data !== true) {
    throw new Error("Invalid or expired recovery code.");
  }
  const { error: updateError } = await adminClient.auth.admin.updateUserById(
    verification.userId,
    { password: params.newPassword },
  );
  if (updateError !== null) {
    const rollbackResponse = RecoveryRotationResponseSchema.parse(await adminClient.rpc("rotate_recovery_code_for_reset", {
      p_user_id: verification.userId,
      p_expected_hash: replacementHash,
      p_replacement_hash: verification.codeHash,
    }));
    if (rollbackResponse.error !== null || rollbackResponse.data !== true) {
      throw new Error(`Could not reset password or restore recovery code: ${formatError(updateError)}; ${formatError(rollbackResponse.error)}`);
    }
    throw new Error(`Could not reset password: ${formatError(updateError)}`);
  }
  return { reset: true };
}
