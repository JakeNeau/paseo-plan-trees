const LONGEST_SENTENCE = 300;
// a system error names a code before its text, such as “ENOENT: no such file or directory”
const SYSTEM_CODE = /\bE[A-Z]{3,}\b/;

/**
 * Returns the message of an error when it reads as a sentence for the user, and the fallback otherwise.
 * It logs an error that it hides, so call it where the error arrives and not while rendering.
 */
export function messageFor(error: unknown, fallback: string): string {
  const message = (error instanceof Error ? error.message : typeof error === "string" ? error : "").trim();
  if (isForUser(error, message)) return message;
  console.error("[plan-trees]", error);
  return fallback;
}

/** Errors reach the client as plain text, so only the form of the text tells them apart. */
function isForUser(error: unknown, message: string): boolean {
  const isFault = error instanceof Error && error.name !== "Error";
  return (
    !isFault &&
    message.length <= LONGEST_SENTENCE &&
    /^[\p{Lu}\d“][^\n{}<>]*[.!?]$/u.test(message) &&
    !SYSTEM_CODE.test(message)
  );
}
