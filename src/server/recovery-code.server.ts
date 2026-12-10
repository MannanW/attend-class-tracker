import { randomBytes } from "node:crypto";

import { compare, hash } from "bcryptjs";

import {
  isValidUsername,
  normalizeUsername,
  usernameToInternalEmail,
} from "@/lib/domain";

import {
  createSupabaseAdminClient,
  createSupabaseServerAnonClient,
} from "./supabase-admin.server";

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BCRYPT_ROUNDS = 10;

function errorMessage(error: Error | string | null | undefined): string {
  if (error === null || error === undefined) {
    return "unknown error";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return JSON.stringify(error);
}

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

  const adminClient = createSupabaseAdminClient();
  if (adminClient !== null) {
    const { data, error } = await adminClient
      .from("profiles")
      .select("id")
      .eq("username", normalized)
      .maybeSingle();

    if (error !== null) {
      throw new Error(`Failed to check username availability: ${errorMessage(error)}`);
    }
    return { valid: true, available: data === null, configured: true };
  }

  const anonClient = createSupabaseServerAnonClient();
  if (anonClient === null) {
    return { valid: true, available: false, configured: false };
  }

  const rpcResponse = await anonClient.rpc("is_username_available", {
    candidate: normalized,
  });
  if (rpcResponse.error !== null) {
    throw new Error(`Failed to check username availability: ${errorMessage(rpcResponse.error)}`);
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
    throw new Error(`Could not initialize user profile: ${errorMessage(profileError)}`);
  }

  const { data: existingCodeRow, error: existingCodeError } = await adminClient
    .from("recovery_codes")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existingCodeError !== null) {
    throw new Error(`Could not check recovery code state: ${errorMessage(existingCodeError)}`);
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
    throw new Error(`Could not store recovery code hash: ${errorMessage(insertError)}`);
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
    throw new Error(`Could not record recovery code acknowledgment: ${errorMessage(error)}`);
  }

  return { acknowledged: true };
}

/**
 * Verifies a one-time recovery code against the stored server-side hash.
 * Does not expose the hash to the client.
 */
export type VerifyRecoveryCodeResult = {
  readonly valid: boolean;
  readonly userId: string | null;
};

export async function verifyRecoveryCodeServer(params: {
  readonly accessToken: string;
  readonly recoveryCode: string;
}): Promise<VerifyRecoveryCodeResult> {
  const adminClient = createSupabaseAdminClient();
  if (adminClient === null) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required on the server.");
  }
  const { data: userData, error: userError } = await adminClient.auth.getUser(params.accessToken);
  if (userError !== null || userData.user === null) {
    throw new Error("Invalid or expired session.");
  }
  const { data: codeRow, error: codeError } = await adminClient
    .from("recovery_codes")
    .select("user_id, code_hash")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (codeError !== null) {
    throw new Error(`Could not verify recovery code: ${errorMessage(codeError)}`);
  }
  if (codeRow === null || codeRow.code_hash === null) {
    return { valid: false, userId: null };
  }
  const isValid = await compare(params.recoveryCode, String(codeRow.code_hash ?? ""));
  return { valid: isValid, userId: isValid ? userData.user.id : null };
}
/**
 * Resets the user password using a verified one-time recovery code.
 * Invalidates (rotates) the used recovery code so it cannot be reused.
 *
 * @param params - The password reset parameters.
 * @param params.accessToken - The user's Supabase access token.
 * @param params.recoveryCode - The one-time recovery code.
 * @param params.newPassword - The new password to set.
 * @returns Whether the password was reset successfully.
 */
export async function resetPasswordWithRecoveryCodeServer(params: {
  readonly accessToken: string;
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
  const verification = await verifyRecoveryCodeServer(params);
  if (!verification.valid || verification.userId === null) {
    throw new Error("Invalid or expired recovery code.");
  }
  const { error: updateError } = await adminClient.auth.admin.updateUserById(
    verification.userId,
    { password: params.newPassword },
  );
  if (updateError !== null) {
    throw new Error(`Could not reset password: ${errorMessage(updateError)}`);
  }
  // Rotate/invalidate the used recovery code so it cannot be reused.
  const { error: rotateError } = await adminClient
    .from("recovery_codes")
    .update({ code_hash: null })
    .eq("user_id", verification.userId);
  if (rotateError !== null) {
    throw new Error(`Could not invalidate recovery code: ${errorMessage(rotateError)}`);
  }
  return { reset: true };
}
