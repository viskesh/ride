import { Module, forwardRef } from '@nestjs/common';
import { DispatchService } from './dispatch.service';
import { LocationsModule } from '../locations/locations.module';
import { OsrmModule } from '../../common/osrm/osrm.module';
import { RedisModule } from '../../common/redis/redis.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { WsModule } from '../../ws/ws.module';

@Module({
  imports: [
    PrismaModule,
    LocationsModule,
    OsrmModule,
    RedisModule,
    forwardRef(() => WsModule),
  ],
  providers: [DispatchService],
  exports: [DispatchService],
})
export class DispatchModule {}
