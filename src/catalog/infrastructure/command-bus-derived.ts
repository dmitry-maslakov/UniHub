import { Injectable } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { ContentHash } from '@app/kernel';
import { DropDerivedContentCommand } from '../application/commands.js';
import { DerivedContent } from '../application/lifecycle.ports.js';

@Injectable()
export class CommandBusDerived extends DerivedContent {
  constructor(private readonly commands: CommandBus) {
    super();
  }

  async drop(hashes: readonly string[]) {
    await this.commands.execute(
      new DropDerivedContentCommand(hashes as readonly ContentHash[]),
    );
  }
}
