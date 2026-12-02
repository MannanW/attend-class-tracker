export type SupabasePublicConfig = {
  readonly url: string;
  readonly anonKey: string;
};

export type SupabaseServerConfig = SupabasePublicConfig & {
  readonly serviceRoleKey: string | null;
};

function readNonEmptyString(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const viteUrl = readNonEmptyString(import.meta.env.VITE_SUPABASE_URL);
  const viteAnonKey = readNonEmptyString(import.meta.env.VITE_SUPABASE_ANON_KEY);

  if (viteUrl !== null && viteAnonKey !== null) {
    return { url: viteUrl, anonKey: viteAnonKey };
  }

  if (typeof process !== "undefined") {
    const processUrl = readNonEmptyString(
      process.env["VITE_SUPABASE_URL"] ?? process.env["SUPABASE_URL"],
    );
    const processAnonKey = readNonEmptyString(
      process.env["VITE_SUPABASE_ANON_KEY"] ?? process.env["SUPABASE_ANON_KEY"],
    );
    if (processUrl !== null && processAnonKey !== null) {
      return { url: processUrl, anonKey: processAnonKey };
    }
  }

  return null;
}

export function isSupabaseConfigured(): boolean {
  return getSupabasePublicConfig() !== null;
}

export function getSupabaseServerConfig(): SupabaseServerConfig | null {
  if (typeof process === "undefined") {
    return null;
  }
  const url = readNonEmptyString(process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"]);
  const anonKey = readNonEmptyString(
    process.env["SUPABASE_ANON_KEY"] ?? process.env["VITE_SUPABASE_ANON_KEY"],
  );
  if (url === null || anonKey === null) {
    return null;
  }
  const serviceRoleKey = readNonEmptyString(process.env["SUPABASE_SERVICE_ROLE_KEY"]);
  return {
    url,
    anonKey,
    serviceRoleKey,
  };
}
