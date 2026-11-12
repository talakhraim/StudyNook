/*
A rule failure, named in domain vocabulary.
The service returns the code. An HTTP handler turns it into a status later.
*/

export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}