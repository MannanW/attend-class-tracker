import { randomBytes } from "node:crypto";

import { hash } from "bcryptjs";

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
      throw new Error(`Failed to check username availability: ${error.message}`);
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
    throw new Error(`Failed to check username availability: ${rpcResponse.error.message}`);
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
    throw new Error(`Could not initialize user profile: ${profileError.message}`);
  }

  const { data: existingCodeRow, error: existingCodeError } = await adminClient
    .from("recovery_codes")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existingCodeError !== null) {
    throw new Error(`Could not check recovery code state: ${existingCodeError.message}`);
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
    throw new Error(`Could not store recovery code hash: ${insertError.message}`);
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
    throw new Error(`Could not record recovery code acknowledgment: ${error.message}`);
  }

  return { acknowledged: true };
}
