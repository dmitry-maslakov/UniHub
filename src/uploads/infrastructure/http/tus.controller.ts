import {
  Controller,
  Delete,
  Head,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import { CurrentUserId } from '../../../identity/contracts.js';
import { TusUploads } from '../tus-uploads.js';

// tus at /api/me/uploads (README, Uploads): a request handed to @tus/server
// as it came, which answers it itself (@Res()), past the session guard
// every route has; a HEAD or PATCH of an upload that finished is answered
// here as done (TusUploads.answerFinished), tus having let go of it. Beginning one counts against `uploads`, its parts and
// their checks against `api`. tus is no REST of the API's, so it's left
// out of the documents: README says what it takes.
@ApiExcludeController()
@Controller('me/uploads')
export class TusController {
  constructor(private readonly tus: TusUploads) {}

  @Post()
  @Limited('uploads')
  create(@Req() req: Request, @Res() res: Response) {
    return this.tus.handle(req, res);
  }

  @Patch(':upload')
  @Limited('api')
  async write(
    @CurrentUserId() userId: string,
    @Param('upload') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!(await this.tus.answerFinished(userId, id, 'PATCH', res)))
      await this.tus.handle(req, res);
  }

  @Head(':upload')
  @Limited('api')
  async offset(
    @CurrentUserId() userId: string,
    @Param('upload') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!(await this.tus.answerFinished(userId, id, 'HEAD', res)))
      await this.tus.handle(req, res);
  }

  @Delete(':upload')
  @Limited('api')
  cancel(@Req() req: Request, @Res() res: Response) {
    return this.tus.handle(req, res);
  }
}
