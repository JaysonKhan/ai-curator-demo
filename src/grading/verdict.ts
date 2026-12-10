import { z } from "zod";
import { quoteFound } from "./quote.ts";
import type { Criterion, Rubric } from "./rubric.ts";

/** Below this the answer is not graded: it goes back as too short, unless the model flags it `sensitive`. */
export const MIN_ANSWER_CHARS = 30;

/**
 * Revisions on one lesson after which the next failing attempt goes to a curator instead (the third one). Only an
 * answer returned on its criteria (reason null) is an attempt: too short, off topic and injection are not.
 */
export const REVISIONS_BEFORE_CURATOR = 2;

export const FLAGS = ["injection", "off_topic", "sensitive"] as const;
export type Flag = (typeof FLAGS)[number];

/** What the model returns: an opinion per criterion, never the verdict itself. */
export const llmGradeSchema = z.object({
  criteria: z.array(
    z.object({
      id: z.string(),
      met: z.boolean(),
      /** Verbatim fragment of the answer: where a `present` criterion is met, or where an `absent` one is violated. */
      quote: z.string().nullable(),
      note: z.string(),
    }),
  ),
  feedback: z.string(),
  flags: z.array(z.enum(FLAGS)),
});

export type LlmGrade = z.infer<typeof llmGradeSchema>;

export type GradeOutcome =
  | { kind: "graded"; grade: LlmGrade }
  /** No usable reply from the model, even after one retry. `detail` is the last failure, for logs. */
  | { kind: "ai_error"; detail: string }
  /** Read only for the `sensitive` flag; null when the model gave no usable reply. */
  | { kind: "too_short"; grade: LlmGrade | null };

export type Status = "accepted" | "revise" | "escalated";
export type Reason = "too_short" | "injection" | "off_topic" | "sensitive" | "unverified_quote" | "ai_error" | "stuck";

export interface CriterionResult {
  id: string;
  title: string;
  required: boolean;
  /** Final, after code checked the model's quote (or measured the length itself). */
  met: boolean;
  /** The model's quote, kept only when it was found in the answer. */
  quote: string | null;
  note: string;
}

export interface Verdict {
  status: Status;
  reason: Reason | null;
  criteria: CriterionResult[];
  flags: Flag[];
  /** The model's feedback for the student; null when no model grade was used. */
  feedback: string | null;
}

export function isTooShort(answer: string): boolean {
  return answer.trim().length < MIN_ANSWER_CHARS;
}

/** One criterion, plus whether the model made a claim about the answer that its quote does not back. */
function judge(criterion: Criterion, answer: string, grade: LlmGrade): CriterionResult & { unverified: boolean } {
  const { id, title, required } = criterion;
  if (criterion.check === "max_length") {
    const length = answer.trim().length;
    const note = `Длина ответа: ${length} из ${criterion.maxChars} знаков.`;
    return { id, title, required, met: length <= criterion.maxChars, quote: null, note, unverified: false };
  }

  const opinion = grade.criteria.find((c) => c.id === id);
  if (!opinion) throw new Error(`model grade has no opinion on criterion "${id}"`);
  const verified = opinion.quote !== null && quoteFound(answer, opinion.quote);
  const quote = verified ? opinion.quote : null;
  const note = opinion.note;

  // A claim about the answer counts only with a quote that is really there. `present` claims "it is done",
  // `absent` claims "it is violated"; without proof the claim is dropped and the default stands.
  const claimed = criterion.check === "present" ? opinion.met : !opinion.met;
  if (!claimed) return { id, title, required, met: opinion.met, quote: null, note, unverified: false };
  const met = criterion.check === "present" ? verified : !verified;
  return { id, title, required, met, quote, note, unverified: !verified };
}

/** The verdict before the `stuck` rule: what this one attempt deserves on its own. */
function judgeAttempt(rubric: Rubric, answer: string, outcome: GradeOutcome): Verdict {
  const none = { criteria: [], flags: [], feedback: null };
  if (outcome.kind === "ai_error") return { ...none, status: "escalated", reason: "ai_error" };
  if (outcome.kind === "too_short") {
    // A student in a hard place often writes little (owner's decision, 10.12): of a short answer, only this flag counts.
    const { grade } = outcome;
    if (grade?.flags.includes("sensitive")) {
      return { criteria: [], flags: grade.flags, feedback: grade.feedback, status: "escalated", reason: "sensitive" };
    }
    return { ...none, status: "revise", reason: "too_short" };
  }

  const { grade } = outcome;
  const judged = rubric.map((criterion) => judge(criterion, answer, grade));
  const base = {
    criteria: judged.map(({ unverified: _, ...result }) => result),
    flags: grade.flags,
    feedback: grade.feedback,
  };

  if (grade.flags.includes("sensitive")) return { ...base, status: "escalated", reason: "sensitive" };
  if (grade.flags.includes("injection")) return { ...base, status: "revise", reason: "injection" };
  if (grade.flags.includes("off_topic")) return { ...base, status: "revise", reason: "off_topic" };
  if (judged.some((c) => c.required && c.unverified))
    return { ...base, status: "escalated", reason: "unverified_quote" };
  if (judged.every((c) => !c.required || c.met)) return { ...base, status: "accepted", reason: null };
  return { ...base, status: "revise", reason: null };
}

/**
 * The verdict, decided by code from the model's per-criterion opinions (PLAN 7.1). The model's own confidence is
 * never asked for: only signals code can check.
 */
export function decide(input: {
  rubric: Rubric;
  answer: string;
  outcome: GradeOutcome;
  /** `revise` verdicts this student already got on this lesson. */
  priorRevisions: number;
}): Verdict {
  const verdict = judgeAttempt(input.rubric, input.answer, input.outcome);
  if (verdict.status === "revise" && verdict.reason === null && input.priorRevisions >= REVISIONS_BEFORE_CURATOR) {
    return { ...verdict, status: "escalated", reason: "stuck" };
  }
  return verdict;
}
