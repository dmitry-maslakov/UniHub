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
import { PassThrough } from 'node:stream';
import type { Request } from 'express';
import { Code, ConnectError } from '@connectrpc/connect';
import { RunWriter } from '../../../catalog/contracts.js';
import { AllowAnonymous } from '../../../identity/contracts.js';
import { bearerOf, CallerAuth } from './auth.interceptor.js';

const SHA256_HEADER = 'x-unihub-sha256';
const SHA256 = /^[0-9a-f]{64}$/i;

// no type, or the bytes' own
const isOctetStream = (type: string | undefined) =>
  type === undefined ||
  type.split(';')[0].trim().toLowerCase() === 'application/octet-stream';

// PutBlob's bytes over HTTP/1.1, where a call can't stream from the client
// (ConnectExpress): the run's token as the bearer, the body the bytes. The
// sha256 may come in a header when the sender has the bytes whole; the hub
// answers the one it computed, for the sender to check. Not the web app's
// API: no session, and left out of the documents.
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
    // the writer destroys what it refuses unread; the request's own
    // destroy() would take the socket, and the refusal with it
    const content = request.pipe(new PassThrough());
    request.on('error', (error) => content.destroy(error));
    const { hash } = await this.writer.putBlob(ctx, contentId, content, sha);
    return hash;
  }

  // the session of the run a token is of; Connect's refusals as their HTTP
  // statuses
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
