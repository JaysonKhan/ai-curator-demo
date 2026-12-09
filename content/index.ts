// Demo lessons written for this project. Not taken from any real course.
import type { LessonSeed } from "../src/db/seed.ts";
import { lesson1 } from "./lesson-1-report.ts";
import { lesson2 } from "./lesson-2-first-message.ts";
import { lesson3 } from "./lesson-3-niche.ts";

export const lessons: readonly LessonSeed[] = [lesson1, lesson2, lesson3];
