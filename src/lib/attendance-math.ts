import type { AttendanceStatus } from "./domain";

export type SubjectAttendanceSummary = {
  readonly attendedWeighted: number;
  readonly heldWeighted: number;
  readonly percentage: number | null;
  readonly safeMisses: number | null;
  readonly classesToRecover: number | null;
  readonly isBelowThreshold: boolean;
  readonly isDanger: boolean;
  readonly statusMessage: string;
};

/**
 * Computes weighted attendance metrics per subject.
 *
 * @param subject Subject mandatory flag and session weight (`counts_as`).
 * @param statuses Recorded attendance statuses for the subject.
 * @param dangerMargin Profile danger margin threshold for safe misses.
 * @returns Computed percentage, weighted counts, safe misses/recovery, and status message.
 */
export function calculateSubjectAttendance(
  subject: {
    readonly is_mandatory: boolean;
    readonly counts_as: number;
    readonly baseline_held?: number;
    readonly baseline_attended?: number;
  },
  statuses: ReadonlyArray<AttendanceStatus>,
  dangerMargin: number,
): SubjectAttendanceSummary {
  const weight = Math.max(1, subject.counts_as);
  let attendedWeighted = 0;
  let heldWeighted = 0;

  for (const status of statuses) {
    if (status === "cancelled" || status === "pending") {
      continue;
    }
    heldWeighted += weight;
    if (status === "present" || status === "proxy") {
      attendedWeighted += weight;
    }
  }

  const baselineHeld = Math.max(0, subject.baseline_held ?? 0);
  const baselineAttended = Math.max(0, Math.min(subject.baseline_attended ?? 0, baselineHeld));

  const totalHeld = heldWeighted + baselineHeld;
  const totalAttended = attendedWeighted + baselineAttended;

  if (totalHeld === 0) {
    return {
      attendedWeighted: totalAttended,
      heldWeighted: totalHeld,
      percentage: null,
      safeMisses: null,
      classesToRecover: null,
      isBelowThreshold: false,
      isDanger: false,
      statusMessage: "No classes yet",
    };
  }

  const percentage = (totalAttended / totalHeld) * 100;
  const safeMisses = Math.max(0, Math.floor((4 * totalAttended) / 3 - totalHeld));
  const classesToRecover = Math.max(0, Math.ceil(3 * totalHeld - 4 * totalAttended));
  const isBelowThreshold = 4 * totalAttended < 3 * totalHeld;

  if (!subject.is_mandatory) {
    return {
      attendedWeighted: totalAttended,
      heldWeighted: totalHeld,
      percentage,
      safeMisses,
      classesToRecover,
      isBelowThreshold: false,
      isDanger: false,
      statusMessage: "Optional subject",
    };
  }

  const isDanger = safeMisses <= dangerMargin;
  const statusMessage = isBelowThreshold
    ? `Attend next ${classesToRecover} to reach 75%`
    : `You can miss ${safeMisses} more`;

  return {
    attendedWeighted: totalAttended,
    heldWeighted: totalHeld,
    percentage,
    safeMisses,
    classesToRecover,
    isBelowThreshold,
    isDanger,
    statusMessage,
  };
}


