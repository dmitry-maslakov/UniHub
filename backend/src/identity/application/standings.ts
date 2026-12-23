import { Injectable } from '@nestjs/common';
import { UnknownUserError } from '../domain/errors.js';
import { ReaderRepository } from '../domain/reader.js';
import type { Standing } from '../domain/standing.js';

@Injectable()
export class Standings {
  constructor(private readonly readers: ReaderRepository) {}

  // where a user stands now: admin, banned, or a reader; UnknownUserError
  // for an id no user has
  async of(userId: string): Promise<Standing> {
    const reader = await this.readers.findById(userId);
    if (!reader) throw new UnknownUserError(userId);
    return reader.standing();
  }
}
