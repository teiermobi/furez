/** Typed outcome across layer boundaries: no silent exceptions. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

/** A value that could not be taken over as is: shown to the person, never silently corrected. */
export interface Issue {
  /** Where: a settings path, a text line, a file field. */
  where: string;
  message: string;
  /** What was found, verbatim. */
  found?: string;
}
