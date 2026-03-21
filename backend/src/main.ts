import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api/v1');

  // Cấu hình Swagger
  const config = new DocumentBuilder()
    .setTitle('Flash Sale E-commerce API')
    .setDescription('API documentation for Flash Sale E-commerce chuuẩn senior')
    .setVersion('1.0')
    .addTag('flash-sale')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  app.useGlobalInterceptors(new TransformInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, // Hành động tự động chặt đứt các key rác rưởi người dùng cố tình nhét thêm vào Postman hòng phá API
    forbidNonWhitelisted: true, // Thấy key lạ là báo lỗi liền không khoan nhượng
    transform: true, // Tự động convert ID từ chuỗi ('1') trên URL sang kiểu Number (1) cực kỳ tiện.
  }));


  await app.listen(process.env.PORT ?? 3000);
  console.log(`Application is running on: ${await app.getUrl()}`);
}
bootstrap();
