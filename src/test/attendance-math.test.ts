import { describe, expect, it } from "vitest";

import { calculateSubjectAttendance } from "@/lib/attendance-math";
import type { AttendanceStatus } from "@/lib/domain";

function repeatStatus(status: AttendanceStatus, count: number): Array<AttendanceStatus> {
  return Array.from({ length: count }, () => status);
}

describe("Attendance formulas", () => {
  it("computes A=9, H=12 as 75% and 0 safe misses", () => {
    const result = calculateSubjectAttendance(
      { is_mandatory: true, counts_as: 1 },
      [...repeatStatus("present", 9), ...repeatStatus("absent", 3)],
      2,
    );

    expect(result.attendedWeighted).toBe(9);
    expect(result.heldWeighted).toBe(12);
    expect(result.percentage).toBe(75);
    expect(result.safeMisses).toBe(0);
    expect(result.classesToRecover).toBe(0);
    expect(result.isBelowThreshold).toBe(false);
    expect(result.isDanger).toBe(true);
    expect(result.statusMessage).toBe("You can miss 0 more");
  });

  it("computes A=6, H=10 as 60% and 6 classes to recover", () => {
    const result = calculateSubjectAttendance(
      { is_mandatory: true, counts_as: 1 },
      [...repeatStatus("present", 6), ...repeatStatus("absent", 4)],
      2,
    );

    expect(result.attendedWeighted).toBe(6);
    expect(result.heldWeighted).toBe(10);
    expect(result.percentage).toBe(60);
    expect(result.safeMisses).toBe(0);
    expect(result.classesToRecover).toBe(6);
    expect(result.isBelowThreshold).toBe(true);
    expect(result.isDanger).toBe(true);
    expect(result.statusMessage).toBe("Attend next 6 to reach 75%");
  });

  it("computes A=18, H=20 as 90% and 4 safe misses", () => {
    const result = calculateSubjectAttendance(
      { is_mandatory: true, counts_as: 1 },
      [...repeatStatus("present", 18), ...repeatStatus("absent", 2)],
      2,
    );

    expect(result.attendedWeighted).toBe(18);
    expect(result.heldWeighted).toBe(20);
    expect(result.percentage).toBe(90);
    expect(result.safeMisses).toBe(4);
    expect(result.classesToRecover).toBe(0);
    expect(result.isBelowThreshold).toBe(false);
    expect(result.isDanger).toBe(false);
    expect(result.statusMessage).toBe("You can miss 4 more");
  });

  it("returns No classes yet when H=0 (only cancelled/pending or empty)", () => {
    const result = calculateSubjectAttendance(
      { is_mandatory: true, counts_as: 2 },
      ["pending", "cancelled", "pending"],
      2,
    );

    expect(result.attendedWeighted).toBe(0);
    expect(result.heldWeighted).toBe(0);
    expect(result.percentage).toBeNull();
    expect(result.safeMisses).toBeNull();
    expect(result.classesToRecover).toBeNull();
    expect(result.isDanger).toBe(false);
    expect(result.statusMessage).toBe("No classes yet");
  });

  it("weights present and proxy by counts_as and keeps optional subjects muted without warnings", () => {
    const mandatoryLab = calculateSubjectAttendance(
      { is_mandatory: true, counts_as: 2 },
      ["present", "proxy", "absent", "cancelled", "pending"],
      2,
    );
    expect(mandatoryLab.attendedWeighted).toBe(4);
    expect(mandatoryLab.heldWeighted).toBe(6);
    expect(mandatoryLab.classesToRecover).toBe(2);
    expect(mandatoryLab.isDanger).toBe(true);

    const optionalCourse = calculateSubjectAttendance(
      { is_mandatory: false, counts_as: 1 },
      ["absent", "absent", "present"],
      2,
    );
    expect(optionalCourse.heldWeighted).toBe(3);
    expect(optionalCourse.attendedWeighted).toBe(1);
    expect(optionalCourse.isBelowThreshold).toBe(false);
    expect(optionalCourse.isDanger).toBe(false);
    expect(optionalCourse.statusMessage).toBe("Optional subject");
  });

  it("combines a mid-semester baseline with only the tracked statuses supplied", () => {
    const result = calculateSubjectAttendance(
      { is_mandatory: true, counts_as: 1, baseline_held: 8, baseline_attended: 6 },
      ["present", "absent", "pending", "cancelled"],
      2,
    );
    expect(result.attendedWeighted).toBe(7);
    expect(result.heldWeighted).toBe(10);
    expect(result.percentage).toBe(70);
  });
});
