'use client';

import React, { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { Clock, Flame, Tag } from 'lucide-react';
import { EmptyStateCard, StatusTag, SurfaceCard } from '@/components/ui';
import { agendaHref, fidelizacionHref } from '@/lib/admin-links';
import type { DemandHeatmap } from '@/lib/analytics/reports';
import { formatHour12h, formatTimeHHMM12h } from '@/lib/format';

interface DemandHeatmapCardProps {
  heatmap: DemandHeatmap;
  canManageLoyalty?: boolean;
}

const LEGEND_LEVELS: ReadonlyArray<0 | 1 | 2 | 3 | 4> = [0, 1, 2, 3, 4];

export function DemandHeatmapCard({
  heatmap,
  canManageLoyalty = false,
}: DemandHeatmapCardProps) {
  const [activeCellIdx, setActiveCellIdx] = useState(0);
  const rowCount = heatmap.days.length;
  const colCount = heatmap.hours.length;

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLElement>,
    dayIdx: number,
    hourIdx: number,
  ) => {
    if (rowCount === 0 || colCount === 0) return;
    let nextRow = dayIdx;
    let nextCol = hourIdx;
    if (e.key === 'ArrowRight') nextCol = Math.min(colCount - 1, hourIdx + 1);
    else if (e.key === 'ArrowLeft') nextCol = Math.max(0, hourIdx - 1);
    else if (e.key === 'ArrowDown') nextRow = Math.min(rowCount - 1, dayIdx + 1);
    else if (e.key === 'ArrowUp') nextRow = Math.max(0, dayIdx - 1);
    else if (e.key === 'Home') nextCol = 0;
    else if (e.key === 'End') nextCol = colCount - 1;
    else return;
    e.preventDefault();
    const nextIdx = nextRow * colCount + nextCol;
    setActiveCellIdx(nextIdx);
    const grid = e.currentTarget.closest('.ad-heatmap');
    const target = grid?.querySelector<HTMLElement>(`[data-heatmap-idx="${nextIdx}"]`);
    target?.focus();
  };

  return (
    <SurfaceCard
      id="reports-heatmap-heading"
      title="Días y horas con más citas"
      subtitle="Cuántas citas se agendan cada día entre las 9:00 a.m. y las 8:00 p.m."
    >
      {heatmap.totalBookings === 0 ? (
        <VStack className="ad-empty" gap={2}>
          <EmptyStateCard
            framed={false}
            isCompact
            title="Todavía no hay citas en estas fechas"
            description="Cuando tengas citas confirmadas o completadas, aquí verás los días y horarios con más movimiento."
            actions={<Button label="Ir a agenda" variant="secondary" size="sm" href={agendaHref()} />}
          />
        </VStack>
      ) : (
        <VStack className="ad-card-body" gap={3} paddingBlockStart={4}>
          {heatmap.peakSlot || heatmap.quietSlot ? (
            <HStack justify="between" align="center" gap={2} wrap="wrap">
              <HStack gap={2} wrap="wrap" align="center">
                {heatmap.peakSlot ? (
                  <StatusTag
                    tone="accent"
                    icon={<Flame size={12} aria-hidden="true" />}
                    hasTabularNumbers
                    label={`Más lleno: ${heatmap.peakSlot.dayShort} ${formatTimeHHMM12h(heatmap.peakSlot.hourLabel)}`}
                  />
                ) : null}
                {heatmap.quietSlot ? (
                  <StatusTag
                    tone="neutral"
                    icon={<Clock size={12} aria-hidden="true" />}
                    hasTabularNumbers
                    label={`Más tranquilo: ${heatmap.quietSlot.dayShort} ${formatTimeHHMM12h(heatmap.quietSlot.hourLabel)}`}
                  />
                ) : null}
              </HStack>
              {heatmap.quietSlot && canManageLoyalty ? (
                <Button
                  label="Crear cupón para horas tranquilas"
                  variant="ghost"
                  size="sm"
                  icon={<Tag size={13} aria-hidden="true" />}
                  href={fidelizacionHref({ tab: 'cupones' })}
                />
              ) : null}
            </HStack>
          ) : null}
          <VStack className="ad-table-scroll" gap={0}>
            <section
              className="ad-heatmap"
              aria-label="Citas por día de la semana y hora"
            >
              <Text
                type="supporting"
                color="secondary"
                size="sm"
                weight="medium"
                aria-hidden="true"
              >
                Día
              </Text>
              {heatmap.hours.map((hour) => (
                <Text
                  key={hour}
                  type="supporting"
                  color="secondary"
                  size="sm"
                  justify="center"
                  display="block"
                  hasTabularNumbers
                >
                  {formatHour12h(hour)}
                </Text>
              ))}

              {heatmap.days.map((day, dayIdx) => (
                <React.Fragment key={day.dayOfWeek}>
                  <Text
                    type="supporting"
                    color="secondary"
                    size="sm"
                    weight="semibold"
                  >
                    {day.dayShort}
                  </Text>

                  {day.cells.map((cell, hourIdx) => {
                    const cellIdx = dayIdx * colCount + hourIdx;
                    const isPeak = Boolean(
                      heatmap.peakSlot &&
                        heatmap.peakSlot.dayOfWeek === cell.dayOfWeek &&
                        heatmap.peakSlot.hour === cell.hour,
                    );
                    const countLabel =
                      cell.count === 1 ? '1 cita' : `${cell.count} citas`;
                    const ariaLabel = `${cell.dayLabel} ${formatTimeHHMM12h(cell.hourLabel)}: ${countLabel}${isPeak ? ' · Horario con más citas' : ''}`;

                    return (
                      <Tooltip
                        key={`${cell.dayOfWeek}-${cell.hour}`}
                        content={ariaLabel}
                        placement="above"
                        touchTrigger="tap"
                        hasHoverIndication={false}
                      >
                        <VStack
                          align="center"
                          justify="center"
                          tabIndex={cellIdx === activeCellIdx ? 0 : -1}
                          onFocus={() => setActiveCellIdx(cellIdx)}
                          onKeyDown={(e) => handleCellKeyDown(e, dayIdx, hourIdx)}
                          className="ad-heatmap-cell"
                          data-heatmap-idx={String(cellIdx)}
                          data-level={String(cell.level)}
                          data-peak={isPeak ? 'true' : undefined}
                          aria-label={ariaLabel}
                        >
                          <Text
                            color="inherit"
                            size="sm"
                            weight={cell.level >= 4 ? 'bold' : 'semibold'}
                            hasTabularNumbers
                          >
                            {cell.count > 0 ? String(cell.count) : '·'}
                          </Text>
                        </VStack>
                      </Tooltip>
                    );
                  })}
                </React.Fragment>
              ))}
            </section>
          </VStack>

          <HStack justify="between" align="center" wrap="wrap" gap={3}>
            <Text type="supporting" color="secondary" size="sm" hasTabularNumbers>
              {heatmap.totalBookings} cita{heatmap.totalBookings === 1 ? '' : 's'} en
              horario del salón · máximo {heatmap.maxCount} en una hora
            </Text>

            <HStack gap={1} align="center" aria-hidden="true">
              <Text type="supporting" color="secondary" size="sm">
                Menos
              </Text>
              {LEGEND_LEVELS.map((level) => (
                <VStack
                  key={level}
                  width="1.5rem"
                  align="center"
                  justify="center"
                  className="ad-heatmap-cell"
                  data-level={String(level)}
                >
                  <Text color="inherit" size="sm">
                    {'\u200B'}
                  </Text>
                </VStack>
              ))}
              <Text type="supporting" color="secondary" size="sm">
                Más
              </Text>
            </HStack>
          </HStack>
        </VStack>
      )}
    </SurfaceCard>
  );
}
