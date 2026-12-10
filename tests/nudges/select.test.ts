import { describe, expect, it } from "vitest";
import type { LessonProgress, Progress } from "../../src/db/queries.ts";
import { isDaytime, type NudgeCandidate, selectNudge } from "../../src/nudges/select.ts";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-14T07:00:00Z"); // 12:00 in Tashkent
const ago = (ms: number) => new Date(now.getTime() - ms);

const lessons = (...progress: Progress[]): LessonProgress[] =>
  progress.map((p, i) => ({ id: 10 + i, position: i + 1, title: `Урок ${i + 1}`, progress: p }));

const candidate = (overrides: Partial<NudgeCandidate> = {}): NudgeCandidate => ({
  studentId: 1,
  tgId: 100,
  lastActiveAt: ago(3 * DAY),
  lessons: lessons("new", "new", "new"),
  nudges: [],
  ...overrides,
});

describe("selectNudge", () => {
  it("nudges a student silent for three days about the first lesson not started", () => {
    expect(selectNudge(candidate(), now)).toEqual({
      studentId: 1,
      tgId: 100,
      lesson: { id: 10, position: 1, title: "Урок 1" },
      started: false,
    });
  });

  it("skips lessons passed or waiting for the curator and says when the student has started the lesson", () => {
    const nudge = selectNudge(candidate({ lessons: lessons("done", "review", "in_progress") }), now);
    expect(nudge).toMatchObject({ lesson: { id: 12, position: 3 }, started: true });
  });

  it("waits until three full days of silence", () => {
    expect(selectNudge(candidate({ lastActiveAt: ago(3 * DAY - 60_000) }), now)).toBeNull();
  });

  it("sends at most one nudge in three days, whatever the lesson", () => {
    const recent = [{ lessonId: 11, sentAt: ago(2 * DAY) }];
    expect(selectNudge(candidate({ nudges: recent }), now)).toBeNull();
    const old = [{ lessonId: 11, sentAt: ago(3 * DAY) }];
    expect(selectNudge(candidate({ nudges: old }), now)).not.toBeNull();
  });

  it("stops after three nudges about the same lesson", () => {
    const three = [4, 7, 10].map((d) => ({ lessonId: 10, sentAt: ago(d * DAY) }));
    expect(selectNudge(candidate({ nudges: three }), now)).toBeNull();
    expect(selectNudge(candidate({ nudges: three.slice(1) }), now)).not.toBeNull();
  });

  it("leaves alone a student with nothing left to do", () => {
    expect(selectNudge(candidate({ lessons: lessons("done", "review", "done") }), now)).toBeNull();
  });
});

describe("isDaytime", () => {
  it("is 10:00 to 20:00 in Tashkent (UTC+5)", () => {
    expect(isDaytime(new Date("2026-12-14T05:00:00Z"))).toBe(true);
    expect(isDaytime(new Date("2026-12-14T04:59:00Z"))).toBe(false);
    expect(isDaytime(new Date("2026-12-14T14:59:00Z"))).toBe(true);
    expect(isDaytime(new Date("2026-12-14T15:00:00Z"))).toBe(false);
  });
});
