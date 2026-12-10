import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
/**
 * Turns a thrown value into a single readable string without ever
 * interpolating a raw object (which produced `[object Object]`).
 * @param error - The value from a catch block (Error, string, or nullish).
 * @returns A readable error message.
 */
export function formatError(error: Error | string | null | undefined): string {
  if (error === null || error === undefined) {
    return "unknown error";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return error;
}

