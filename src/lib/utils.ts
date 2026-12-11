import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

type ErrorWithMessage = {
  readonly code?: string;
  readonly message: string;
};

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatError(error: Error | ErrorWithMessage | null | undefined): string {
  if (error === null || error === undefined) {
    return "unknown error";
  }
  return error.message;
}
