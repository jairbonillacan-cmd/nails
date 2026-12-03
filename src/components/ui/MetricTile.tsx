'use client';

import type { ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Card } from '@astryxdesign/core/Card';
import { StatusDot } from '@astryxdesign/core/StatusDot';

type MetricTileTone = 'default' | 'warning' | 'success' | 'accent';

interface MetricTileDelta {
  text: string;
  tone?: MetricTileTone;
  detail?: string;
}

interface MetricTileProps {
  label: string;
  description?: string;
  value: string;
  unitPrefix?: string;
  unitSuffix?: string;
  sub?: string;
  delta?: MetricTileDelta;
  sparkline?: readonly number[];
  tone?: MetricTileTone;
  interactive?: boolean;
  className?: string;
}

export type MetricTileItem = MetricTileProps & { id: string };

interface MetricGridProps {
  ariaLabel: string;
  items: readonly MetricTileItem[];
  cols?: 2 | 3 | 4;
  footerLink?: ReactNode;
  className?: string;
}

const TONE_VALUE_COLOR: Record<MetricTileTone, string> = {
  default: 'var(--color-text-primary)',
  warning: 'var(--color-text-warning)',
  success: 'var(--color-text-success)',
  accent: 'var(--color-text-accent)',
};

function MetricSparkline({ points }: { points: readonly number[] }) {
  if (points.length < 2) return null;
  const width = 64;
  const height = 24;
  const padX = 3;
  const padY = 4;
  const minVal = Math.min(...points);
  const maxVal = Math.max(...points);
  const span = maxVal - minVal;
  const stepX = (width - padX * 2) / (points.length - 1);

  const coords = points.map((val, idx) => {
    const x = padX + idx * stepX;
    const normalized = span === 0 ? 0.5 : (val - minVal) / span;
    const y = height - padY - normalized * (height - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const pathData = coords.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`).join(' ');
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      fill="none"
      aria-hidden="true"
      style={{ flex: '0 0 auto', overflow: 'visible' }}
    >
      <path
        d={pathData}
        stroke="var(--color-text-secondary)"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.6}
      />
      {last ? <circle cx={last.x} cy={last.y} r="2.6" fill="var(--color-accent)" /> : null}
    </svg>
  );
}

function MetricTile({
  label,
  description,
  value,
  unitPrefix,
  unitSuffix,
  sub,
  delta,
  sparkline,
  tone = 'default',
  interactive = false,
  className,
}: MetricTileProps) {
  const isCompact = !description && !(sparkline && sparkline.length >= 2);
  const cardClass = [interactive ? 'fx-card-lift' : '', className ?? ''].filter(Boolean).join(' ');
  const hasDot = tone === 'warning' || tone === 'accent';

  return (
    <Card
      padding={4}
      minHeight={isCompact ? '6.75rem' : '9rem'}
      height="100%"
      className={cardClass || undefined}
    >
      <VStack as="article" gap={isCompact ? 2 : 3} justify="between" height="100%" style={{ minWidth: 0 }}>
        <VStack gap={0.5} style={{ minWidth: 0 }}>
          <HStack gap={1.5} align="center" style={{ minWidth: 0 }}>
            <Text color="primary" weight="semibold" size="sm">
              {label}
            </Text>
            {hasDot ? (
              <StatusDot variant={tone === 'accent' ? 'accent' : 'warning'} label={label} aria-hidden="true" />
            ) : null}
          </HStack>
          {description ? (
            <Text type="supporting" color="secondary">
              {description}
            </Text>
          ) : null}
        </VStack>

        <HStack justify="between" align="end" gap={2} style={{ minWidth: 0 }}>
          <HStack align="end" gap={1.5} wrap="wrap" style={{ minWidth: 0 }}>
            {unitPrefix ? (
              <Text type="supporting" color="secondary" weight="medium">
                {unitPrefix}
              </Text>
            ) : null}
            <Text
              size="2xl"
              weight="bold"
              color={tone === 'accent' ? 'accent' : 'primary'}
              hasTabularNumbers
            >
              {value}
            </Text>
            {unitSuffix ? (
              <Text type="supporting" color="secondary" weight="medium" hasTabularNumbers>
                {unitSuffix}
              </Text>
            ) : null}
          </HStack>
          {sparkline && sparkline.length >= 2 ? <MetricSparkline points={sparkline} /> : null}
        </HStack>

        {delta ? (
          <HStack gap={1.5} align="center" wrap="wrap">
            <Text
              type="supporting"
              weight="semibold"
              hasTabularNumbers
              style={{ color: TONE_VALUE_COLOR[delta.tone ?? 'accent'] }}
            >
              {delta.text}
            </Text>
            {delta.detail ? (
              <Text type="supporting" color="secondary">
                {delta.detail}
              </Text>
            ) : null}
          </HStack>
        ) : sub ? (
          <Text type="supporting" color="secondary">
            {sub}
          </Text>
        ) : null}
      </VStack>
    </Card>
  );
}

export function MetricGrid({
  ariaLabel,
  items,
  cols,
  footerLink,
  className,
}: MetricGridProps) {
  const effectiveCols = cols ?? 4;
  const gridModifier =
    effectiveCols === 4
      ? 'ad-metric-grid-4'
      : effectiveCols === 3
        ? 'ad-metric-grid-3'
        : 'ad-metric-grid-2';

  return (
    <VStack
      as="section"
      aria-label={ariaLabel}
      gap={2}
      className={`ad-metric-grid ${gridModifier}${className ? ` ${className}` : ''}`}
      style={{ minWidth: 0 }}
    >
      <Grid
        columns={{ minWidth: 200, max: effectiveCols }}
        gap={3}
        style={{ minWidth: 0, fontVariantNumeric: 'tabular-nums' }}
      >
        {items.map((item) => (
          <MetricTile
            key={item.id}
            label={item.label}
            description={item.description}
            value={item.value}
            unitPrefix={item.unitPrefix}
            unitSuffix={item.unitSuffix}
            sub={item.sub}
            delta={item.delta}
            sparkline={item.sparkline}
            tone={item.tone}
            interactive={item.interactive}
            className={item.className}
          />
        ))}
      </Grid>
      {footerLink ? <HStack justify="end">{footerLink}</HStack> : null}
    </VStack>
  );
}
