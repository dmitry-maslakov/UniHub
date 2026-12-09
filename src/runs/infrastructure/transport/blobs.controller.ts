import {
  BadRequestException,
  Controller,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Put,
  Req,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Code, ConnectError } from '@connectrpc/connect';
import { SHA256_HEADER } from '@app/connector-kit';
import { RunWriter } from '../../../catalog/contracts.js';
import { AllowAnonymous } from '../../../identity/contracts.js';
import { bearerOf, CallerAuth } from './auth.interceptor.js';

// no type, or the bytes' own
const isOctetStream = (type: string | undefined) =>
  type === undefined ||
  type.split(';')[0].trim().toLowerCase() === 'application/octet-stream';

const SHA256 = /^[0-9a-f]{64}$/i;

// The bytes of a content over HTTP (connectors-v3.md, §8), for a connector
// that reaches the hub by HTTP/1.1, where a call can't stream from the
// client: what Have said "missing" to. The run's token as the bearer, the
// body the bytes as they come, no larger than storage keeps. The sha256 may
// come in a header, when the sender had the bytes whole; a stream has none
// till its end, so the hub answers the one it computed, and the sender
// checks it. Not the API of the web app: no session, the token is the only
// way in, and the route is left out of the documents. The content type is
// application/octet-stream (or none), whatever the file is: 415 for another.
@ApiExcludeController()
@AllowAnonymous()
@Controller('connector/v2/blobs')
export class BlobsController {
  constructor(
    private readonly auth: CallerAuth,
    private readonly writer: RunWriter,
  ) {}

  @Put(':contentId')
  @HttpCode(200)
  @Header('content-type', 'text/plain')
  async put(
    @Param('contentId') contentId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers(SHA256_HEADER) sha: string | undefined,
    @Headers('content-type') contentType: string | undefined,
    @Req() request: Request,
  ) {
    if (sha !== undefined && !SHA256.test(sha))
      throw new BadRequestException(`${SHA256_HEADER} is 64 hex digits`);
    const { ctx } = await this.sessionOf(authorization);
    // the API's body parsers take any other type (JSON, a form) off the
    // stream before this runs: the hub would store the nothing that is left
    if (!isOctetStream(contentType) || request.readableEnded)
      throw new UnsupportedMediaTypeException(
        'the body of a blob is application/octet-stream',
      );
    const { hash } = await this.writer.putBlob(ctx, contentId, request, sha);
    return hash;
  }

  // the session of the run a token is of; the refusals the calls by Connect answer by, as
  // their HTTP statuses
  private async sessionOf(authorization: string | undefined) {
    try {
      return await this.auth.runOf(bearerOf(authorization));
    } catch (error) {
      if (error instanceof ConnectError) {
        if (error.code === Code.Unauthenticated)
          throw new UnauthorizedException('no valid run token');
        if (error.code === Code.ResourceExhausted)
          throw new HttpException(
            error.rawMessage,
            HttpStatus.TOO_MANY_REQUESTS,
          );
      }
      throw error;
    }
  }
}
