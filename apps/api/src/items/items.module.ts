import { Module } from '@nestjs/common';
import { ItemsService } from './items.service';
import { ItemsController } from './items.controller';
import { ItemMergeService } from './item-merge.service';
import { InventoryModule } from '../inventory/inventory.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [InventoryModule, AuditModule],
  controllers: [ItemsController],
  providers: [ItemsService, ItemMergeService],
  exports: [ItemsService],
})
export class ItemsModule {}
