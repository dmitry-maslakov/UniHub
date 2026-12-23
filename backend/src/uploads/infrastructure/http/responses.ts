import { ApiProperty } from '@nestjs/swagger';

// what the uploads routes answer with, described for OpenAPI

export class UploadItemResponse {
  @ApiProperty({
    description: "the item's id, as the course routes and /files/{id} name it",
  })
  id!: string;
}

export class UploadsUsageResponse {
  @ApiProperty({ description: 'bytes your files keep' })
  bytes!: number;

  @ApiProperty({ description: 'your folders and files' })
  items!: number;

  @ApiProperty({ description: 'the most bytes you may keep' })
  maxBytes!: number;

  @ApiProperty({ description: 'the most folders and files you may have' })
  maxItems!: number;
}
