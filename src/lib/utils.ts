import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
type FormattableError = {
  readonly message: string;
  readonly code?: string;
  readonly details?: string | null;
  readonly hint?: string | null;
};

export function formatError(error: FormattableError | null | undefined): string {
  if (error === null || error === undefined) {
    return "unknown error";
  }
  return error.message;
}

