import {
  AccessTokens,
  type TokenCheck,
  type TokenRequest,
} from '../domain/access-tokens.js';
import { ReaderRepository, type Reader } from '../domain/reader.js';

// In-memory ports for the application's unit tests.

export class InMemoryReaders extends ReaderRepository {
  constructor(readonly byId = new Map<string, Reader>()) {
    super();
  }

  async findById(userId: string) {
    return this.byId.get(userId) ?? null;
  }
}

// what each token checks as, by the Authorization it comes in
export class FakeAccessTokens extends AccessTokens {
  constructor(readonly byAuthorization = new Map<string, TokenCheck>()) {
    super();
  }

  async verify({ authorization }: TokenRequest) {
    return this.byAuthorization.get(authorization ?? '') ?? null;
  }
}
