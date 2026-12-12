import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { UnknownUserError } from '../domain/errors.js';
import { ReaderRepository } from '../domain/reader.js';
import { StandingQuery } from './queries.js';

@QueryHandler(StandingQuery)
export class StandingHandler implements IQueryHandler<StandingQuery> {
  constructor(private readonly readers: ReaderRepository) {}

  async execute({ userId }: StandingQuery) {
    const reader = await this.readers.findById(userId);
    if (!reader) throw new UnknownUserError(userId);
    return reader.standing();
  }
}
