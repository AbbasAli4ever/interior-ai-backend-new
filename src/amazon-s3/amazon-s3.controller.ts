import { Controller, Get, Query, BadRequestException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { AmazonS3Service } from './amazon-s3.service';

@ApiTags('S3')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('jwt'))
@Controller('s3')
export class AmazonS3Controller {
  constructor(private readonly amazonS3Service: AmazonS3Service) {}

  /**
  * GET /s3/presigned-url?fileType=image/jpeg (optional: fileName=room.jpg)
   *
   * Returns a short-lived S3 pre-signed upload URL and the permanent
   * public URL where the file will live after the client PUTs to S3.
   */
  @Get('view-url')
  @ApiOperation({
    summary: 'Get a pre-signed S3 view/download URL for an existing object',
    description: 'Returns a short-lived signed GET URL for viewing a private S3 object.',
  })
  @ApiQuery({ name: 'key', required: true, example: 'interior-app/uuid.jpg' })
  @ApiResponse({
    status: 200,
    schema: { example: { url: 'https://swiftnine-apps.s3.eu-north-1.amazonaws.com/interior-app/uuid.jpg?X-Amz-...' } },
  })
  async getViewUrl(@Query('key') key: string) {
    if (!key) throw new BadRequestException('Query parameter "key" is required.');
    const url = await this.amazonS3Service.generatePresignedDownloadUrl(key);
    return { url };
  }

  @Get('presigned-url')
  @ApiOperation({
    summary: 'Get a pre-signed S3 upload URL',
    description:
      'Returns a temporary uploadUrl (PUT to this from your client) and the permanent publicUrl where the image will be accessible after upload.',
  })
  @ApiQuery({ name: 'fileType', required: true, example: 'image/jpeg' })
  @ApiResponse({
    status: 200,
    description: 'Pre-signed URL generated successfully.',
    schema: {
      example: {
        uploadUrl: 'https://swiftnine-apps.s3.eu-north-1.amazonaws.com/interior-app/<uuid>.jpg?X-Amz-...',
        publicUrl: 'https://swiftnine-apps.s3.eu-north-1.amazonaws.com/interior-app/<uuid>.jpg',
        s3Key: 'interior-app/<uuid>.jpg',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Missing or invalid query parameters.' })
  async getPresignedUrl(@Query('fileType') fileType: string) {
    if (!fileType) {
      throw new BadRequestException('Query parameter "fileType" is required.');
    }

    const { uploadUrl, publicUrl, s3Key } = await this.amazonS3Service.generatePresignedUploadUrl(fileType);

    return { uploadUrl, publicUrl, s3Key };
  }
}
