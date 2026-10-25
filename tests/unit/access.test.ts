import { describe, expect, it } from "vitest";
import { canAccessLesson, canPurchase } from "@/lib/enrollment/access";

const published = { status: "PUBLISHED" as const, isPreview: false };
const preview = { status: "PUBLISHED" as const, isPreview: true };
const draftLesson = { status: "DRAFT" as const, isPreview: false };
const active = { status: "ACTIVE" as const };
const revoked = { status: "REVOKED" as const };

describe("canAccessLesson", () => {
  it("visitors cannot watch paid lessons", () => {
    expect(canAccessLesson({ course: { status: "PUBLISHED" }, lesson: published, enrollment: null })).toEqual({
      allowed: false,
      reason: "not_enrolled",
    });
  });

  it("visitors can watch preview lessons of a published course", () => {
    expect(canAccessLesson({ course: { status: "PUBLISHED" }, lesson: preview, enrollment: null }).allowed).toBe(true);
  });

  it("previews close when the course is not publicly published", () => {
    for (const status of ["DRAFT", "UNPUBLISHED", "ARCHIVED"] as const) {
      expect(canAccessLesson({ course: { status }, lesson: preview, enrollment: null }).allowed).toBe(false);
    }
  });

  it("owners keep access when a course is unpublished or archived (PRD §13.9)", () => {
    for (const status of ["PUBLISHED", "UNPUBLISHED", "ARCHIVED"] as const) {
      expect(canAccessLesson({ course: { status }, lesson: published, enrollment: active })).toEqual({
        allowed: true,
        reason: "owner",
      });
    }
  });

  it("nobody but admins sees draft lessons", () => {
    expect(canAccessLesson({ course: { status: "PUBLISHED" }, lesson: draftLesson, enrollment: active }).allowed).toBe(
      false,
    );
    expect(
      canAccessLesson({ course: { status: "DRAFT" }, lesson: draftLesson, enrollment: null, isAdmin: true }).allowed,
    ).toBe(true);
  });

  it("revoked owners lose paid lessons but still get public previews", () => {
    expect(canAccessLesson({ course: { status: "PUBLISHED" }, lesson: published, enrollment: revoked })).toEqual({
      allowed: false,
      reason: "revoked",
    });
    expect(canAccessLesson({ course: { status: "PUBLISHED" }, lesson: preview, enrollment: revoked }).allowed).toBe(
      true,
    );
  });
});

describe("canPurchase", () => {
  it("only published courses are purchasable", () => {
    expect(canPurchase({ status: "PUBLISHED" }, null)).toBe(true);
    expect(canPurchase({ status: "DRAFT" }, null)).toBe(false);
    expect(canPurchase({ status: "UNPUBLISHED" }, null)).toBe(false);
  });

  it("an owner cannot buy the same course again", () => {
    expect(canPurchase({ status: "PUBLISHED" }, active)).toBe(false);
  });

  it("a student whose access was revoked can buy again", () => {
    expect(canPurchase({ status: "PUBLISHED" }, revoked)).toBe(true);
  });
});
