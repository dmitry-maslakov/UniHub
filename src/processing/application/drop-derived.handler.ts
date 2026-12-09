import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { DropDerivedContentCommand } from '../../catalog/contracts.js';
import { RepresentationRepository } from '../domain/representation.js';
import { UnpackingRepository } from '../domain/unpacking.js';

// Takes away what was made of bytes no link refers to any longer (catalog's
// lifecycle says which): the texts of the processors and the trees of
// archives. The search index drops them after it, as its reconcile finds
// a key in the index that postgres has none of, and drops the records
// itself on the event the same lifecycle sends.
@CommandHandler(DropDerivedContentCommand)
export class DropDerivedContentHandler implements ICommandHandler<DropDerivedContentCommand> {
  constructor(
    private readonly representations: RepresentationRepository,
    private readonly unpackings: UnpackingRepository,
  ) {}

  async execute({ hashes }: DropDerivedContentCommand) {
    await this.representations.removeOf(hashes);
    await this.unpackings.removeOf(hashes);
  }
}
