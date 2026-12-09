/** An error with an exit code: 1 error, 2 bad usage, 3 ambiguous id, 4 not found. */
export class GraphError extends Error {
  constructor(
    message: string,
    readonly code: 1 | 2 | 3 | 4 = 1,
  ) {
    super(message);
  }
}
