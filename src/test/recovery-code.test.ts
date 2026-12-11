import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const RECOVERY_CODE = "ATTEND-ABCD-EFGH-JKLM";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  updateUserById: vi.fn(),
  codeHash: "",
}));

vi.mock("@/server/supabase-admin.server", () => ({
  createSupabaseServerAnonClient: vi.fn(),
  createSupabaseAdminClient: () => ({
    from: mocks.from,
    rpc: mocks.rpc,
    auth: { admin: { updateUserById: mocks.updateUserById } },
  }),
}));

import {
  hashRecoveryCodeServerSide,
  resetPasswordWithRecoveryCodeServer,
  verifyRecoveryCodeServer,
} from "@/server/recovery-code.server";

function installFakeDatabase(): void {
  mocks.from.mockImplementation((table: string) => {
    if (table === "profiles") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: { id: USER_ID }, error: null }),
          }),
        }),
      };
    }
    if (table === "recovery_codes") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({
              data: mocks.codeHash.length === 0 ? null : { user_id: USER_ID, code_hash: mocks.codeHash },
              error: null,
            }),
          }),
        }),
      };
    }
    throw new Error("Unexpected table: " + table);
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.codeHash = await hashRecoveryCodeServerSide(RECOVERY_CODE);
  mocks.updateUserById.mockResolvedValue({ error: null });
  mocks.rpc.mockImplementation((_name: string, params: {
    readonly p_expected_hash: string;
    readonly p_replacement_hash: string;
  }) => {
    if (params.p_expected_hash !== mocks.codeHash) {
      return Promise.resolve({ data: false, error: null });
    }
    mocks.codeHash = params.p_replacement_hash;
    return Promise.resolve({ data: true, error: null });
  });
  installFakeDatabase();
});

describe("recovery-code password reset", () => {
  it("verifies a signed-out user by username without returning the hash", async () => {
    await expect(verifyRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE.toLowerCase(),
    })).resolves.toEqual({ valid: true });
    await expect(verifyRecoveryCodeServer({
      username: "student",
      recoveryCode: "ATTEND-WRONG-CODE-0000",
    })).resolves.toEqual({ valid: false });
  });

  it("updates the password and rotates the code so it cannot be reused", async () => {
    const previousHash = mocks.codeHash;
    await expect(resetPasswordWithRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
      newPassword: "new-password",
    })).resolves.toEqual({ reset: true });
    expect(mocks.updateUserById).toHaveBeenCalledWith(USER_ID, { password: "new-password" });
    expect(mocks.codeHash).not.toBe(previousHash);
    expect(mocks.codeHash).not.toBeNull();
    await expect(resetPasswordWithRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
      newPassword: "another-password",
    })).rejects.toThrow("Invalid or expired recovery code");
    expect(mocks.updateUserById).toHaveBeenCalledTimes(1);
  });

  it("restores the recovery code when the Auth password update fails", async () => {
    const previousHash = mocks.codeHash;
    mocks.updateUserById.mockResolvedValue({ error: { message: "Auth unavailable" } });
    await expect(resetPasswordWithRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
      newPassword: "new-password",
    })).rejects.toThrow("Could not reset password");
    expect(mocks.codeHash).toBe(previousHash);
    await expect(verifyRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
    })).resolves.toEqual({ valid: true });
  });
});
