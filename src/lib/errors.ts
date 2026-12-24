/** An error whose message is safe and useful to show the reader, with the status to send it under. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const unauthorized = () => new HttpError(401, "Sign in to do that");
export const forbidden = () => new HttpError(403, "That belongs to another reader");
export const notFound = (what = "Not found") => new HttpError(404, what);
