import { Module, forwardRef } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { DispatchModule } from '../dispatch/dispatch.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { WsModule } from '../../ws/ws.module';

@Module({
  imports: [
    PrismaModule,
    DispatchModule,
    forwardRef(() => WsModule),
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
