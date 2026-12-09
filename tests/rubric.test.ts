import { describe, expect, it } from "vitest";
import { lessons } from "../content/index.ts";
import { lessonSchema } from "../src/db/seed.ts";
import { rubricSchema } from "../src/grading/rubric.ts";

const present = { id: "uses_report", title: "Опирается на отчёт", required: true, check: "present", guide: "..." };

describe("rubricSchema", () => {
  it("accepts present, absent and max_length criteria", () => {
    const rubric = [
      present,
      { id: "no_labels", title: "Без ярлыков", required: true, check: "absent", guide: "..." },
      { id: "length", title: "До 600 знаков", required: false, check: "max_length", maxChars: 600 },
    ];
    expect(rubricSchema.parse(rubric)).toHaveLength(3);
  });

  it("rejects a rubric with no required criterion: nothing could fail the answer", () => {
    expect(() => rubricSchema.parse([{ ...present, required: false }])).toThrow(/required/);
  });

  it("rejects duplicate criterion ids", () => {
    expect(() => rubricSchema.parse([present, present])).toThrow(/unique/);
  });

  it("rejects a max_length criterion without a limit", () => {
    expect(() => rubricSchema.parse([{ id: "length", title: "x", required: true, check: "max_length" }])).toThrow();
  });
});

describe("demo content", () => {
  it("every lesson passes the schema", () => {
    for (const lesson of lessons) expect(() => lessonSchema.parse(lesson)).not.toThrow();
  });

  it("has three lessons numbered 1..3", () => {
    expect(lessons.map((l) => l.position)).toEqual([1, 2, 3]);
  });
});
