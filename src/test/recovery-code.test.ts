import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const USER_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const RECOVERY_CODE = "ATTEND-ABCD-EFGH-JKLM";

import {
  hashRecoveryCodeServerSide,
  resetPasswordWithRecoveryCodeServer,
  verifyRecoveryCodeServer,
} from "@/server/recovery-code.server";

let codeHash = "";
let failAuthUpdate = false;
const authUpdates: Array<{ readonly id: string; readonly password: string }> = [];
const RotationSchema = z.object({
  p_expected_hash: z.string(),
  p_replacement_hash: z.string(),
});

function installFakeSupabase(): void {
  const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
    .mockImplementation((input, init) => {
      const url = new URL(z.string().parse(input));
      if (url.pathname === "/rest/v1/profiles") {
        return Promise.resolve(Response.json({ id: USER_ID }));
      }
      if (url.pathname === "/rest/v1/recovery_codes") {
        return Promise.resolve(Response.json(codeHash.length === 0 ? null : { user_id: USER_ID, code_hash: codeHash }));
      }
      if (url.pathname === "/rest/v1/rpc/rotate_recovery_code_for_reset") {
        const body = RotationSchema.parse(JSON.parse(z.string().parse(init?.body)));
        if (body.p_expected_hash !== codeHash) {
          return Promise.resolve(Response.json(false));
        }
        codeHash = body.p_replacement_hash;
        return Promise.resolve(Response.json(true));
      }
      if (url.pathname.startsWith("/auth/v1/admin/users/")) {
        if (failAuthUpdate) {
          return Promise.resolve(Response.json({ message: "Auth unavailable" }, { status: 500 }));
        }
        const id = z.uuid().parse(url.pathname.split("/").at(-1));
        const body = z.object({ password: z.string() }).parse(JSON.parse(z.string().parse(init?.body)));
        authUpdates.push({ id, password: body.password });
        return Promise.resolve(Response.json({ user: { id } }));
      }
      return Promise.resolve(Response.json({ message: "Not found" }, { status: 404 }));
    });
  vi.stubGlobal("fetch", fetchMock);
}

beforeEach(async () => {
  codeHash = await hashRecoveryCodeServerSide(RECOVERY_CODE);
  failAuthUpdate = false;
  authUpdates.length = 0;
  vi.stubEnv("SUPABASE_URL", "https://attend.test");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon-test-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-test-key");
  installFakeSupabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
    const previousHash = codeHash;
    await expect(resetPasswordWithRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
      newPassword: "new-password",
    })).resolves.toEqual({ reset: true });
    expect(authUpdates).toEqual([{ id: USER_ID, password: "new-password" }]);
    expect(codeHash).not.toBe(previousHash);
    expect(codeHash.length).toBeGreaterThan(0);
    await expect(resetPasswordWithRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
      newPassword: "another-password",
    })).rejects.toThrow("Invalid or expired recovery code");
    expect(authUpdates).toHaveLength(1);
  });

  it("restores the recovery code when the Auth password update fails", async () => {
    const previousHash = codeHash;
    failAuthUpdate = true;
    await expect(resetPasswordWithRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
      newPassword: "new-password",
    })).rejects.toThrow("Could not reset password");
    expect(codeHash).toBe(previousHash);
    await expect(verifyRecoveryCodeServer({
      username: "student",
      recoveryCode: RECOVERY_CODE,
    })).resolves.toEqual({ valid: true });
  });
});
