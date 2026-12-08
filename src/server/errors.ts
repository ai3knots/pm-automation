/** An expected failure, with a message that is safe to show to staff. */
export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}
