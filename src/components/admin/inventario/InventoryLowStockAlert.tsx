'use client';

import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { InventoryItem } from '@/lib/types';

interface InventoryLowStockAlertProps {
  lowStock: readonly InventoryItem[];
  isFilteredToLowStock: boolean;
  onToggleLowStockFilter: () => void;
}

export function InventoryLowStockAlert({
  lowStock,
  isFilteredToLowStock,
  onToggleLowStockFilter,
}: InventoryLowStockAlertProps) {
  if (lowStock.length === 0) return null;

  const previewNames = lowStock
    .slice(0, 3)
    .map((item) => item.name)
    .join(', ');
  const extraCount = lowStock.length - 3;
  const description =
    extraCount > 0 ? `${previewNames} y ${extraCount} más` : previewNames;

  return (
    <Banner
      collapsible={false}
      status="warning"
      role="status"
      title={`${lowStock.length} ${lowStock.length === 1 ? 'producto por acabarse' : 'productos por acabarse'}`}
      description={description}
      endContent={
        <Button
          type="button"
          label={isFilteredToLowStock ? 'Ver todo' : 'Ver solo por acabarse'}
          variant="secondary"
          size="sm"
          onClick={onToggleLowStockFilter}
        />
      }
    />
  );
}
