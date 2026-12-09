import { z } from "zod";

const base = {
  id: z.string().regex(/^[a-z][a-z0-9_]*$/, "snake_case id"),
  /** Shown to the student next to the verdict. */
  title: z.string().trim().min(1),
  /** A required criterion that is not met sends the answer back for revision. */
  required: z.boolean(),
};

/**
 * Three ways a criterion is checked, so that every claim about the answer can be verified by code:
 * - `present`: the model says the answer does it and must quote where; code checks the quote is in the answer.
 * - `absent`: met unless the model quotes a violation; code checks that quote the same way.
 * - `max_length`: measured by code, the model is not asked.
 * `guide` tells the model what counts (for `absent`: what counts as a violation).
 */
export const criterionSchema = z.discriminatedUnion("check", [
  z.object({ ...base, check: z.literal("present"), guide: z.string().trim().min(1) }),
  z.object({ ...base, check: z.literal("absent"), guide: z.string().trim().min(1) }),
  z.object({ ...base, check: z.literal("max_length"), maxChars: z.number().int().positive() }),
]);

export const rubricSchema = z
  .array(criterionSchema)
  .min(1)
  .refine((rubric) => rubric.some((c) => c.required), "at least one criterion must be required")
  .refine((rubric) => new Set(rubric.map((c) => c.id)).size === rubric.length, "criterion ids must be unique");

export type Criterion = z.infer<typeof criterionSchema>;
export type Rubric = z.infer<typeof rubricSchema>;
