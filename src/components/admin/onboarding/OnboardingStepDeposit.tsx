'use client';

import NextLink from 'next/link';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Wallet } from 'lucide-react';
import { validateDepositClabe } from '@/components/admin/marca/brandFormUtils';
import { ajustesHref } from '@/lib/admin-links';

interface OnboardingStepDepositProps {
  depositEnabled: boolean;
  depositAmountMxn: number;
  depositBank: string;
  depositHolder: string;
  depositClabe: string;
  instagramHandle: string;
  currency?: 'MXN' | 'USD';
  onChangeDepositEnabled: (value: boolean) => void;
  onChangeDepositAmountMxn: (value: number) => void;
  onChangeDepositBank: (value: string) => void;
  onChangeDepositHolder: (value: string) => void;
  onChangeDepositClabe: (value: string) => void;
  onChangeInstagramHandle: (value: string) => void;
}

export function OnboardingStepDeposit({
  depositEnabled,
  depositAmountMxn,
  depositBank,
  depositHolder,
  depositClabe,
  instagramHandle,
  currency = 'MXN',
  onChangeDepositEnabled,
  onChangeDepositAmountMxn,
  onChangeDepositBank,
  onChangeDepositHolder,
  onChangeDepositClabe,
  onChangeInstagramHandle,
}: OnboardingStepDepositProps) {
  const clabeError = depositEnabled ? validateDepositClabe(depositClabe) : null;

  return (
    <VStack gap={4}>
      <VStack gap={1}>
        <HStack justify="between" align="center" wrap="wrap" gap={2}>
          <Heading level={2} className="lk-serif ad-h2">
            2. Configura tu anticipo
          </Heading>
          <NextLink href={ajustesHref({ tab: 'cobro', focus: 'clabe' })} className="ad-inline-link">
            Ajustes de cobro →
          </NextLink>
        </HStack>
        <Text color="secondary">
          Así evitas cancelaciones de último minuto.
        </Text>
      </VStack>

      <Switch
        label="Pedir anticipo para apartar cita"
        description="Las clientas suben su comprobante o te lo mandan por Instagram."
        value={depositEnabled}
        onChange={onChangeDepositEnabled}
      />

      {depositEnabled ? (
        <VStack gap={3}>
          <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
            <NumberInput
              label={`Monto de anticipo (${currency})`}
              value={depositAmountMxn}
              min={0}
              step={50}
              isIntegerOnly
              onChange={onChangeDepositAmountMxn}
            />
            <TextInput
              label="Banco"
              placeholder="Ej. BBVA o Mercado Pago"
              value={depositBank}
              onChange={onChangeDepositBank}
            />
          </Grid>
          <TextInput
            label="Titular de la cuenta"
            placeholder="Nombre completo del titular"
            value={depositHolder}
            onChange={onChangeDepositHolder}
          />
          <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
            <TextInput
              label="Cuenta CLABE"
              description="18 dígitos sin guiones (los espacios no afectan)"
              placeholder="0000 0000 0000 000000"
              inputMode="numeric"
              value={depositClabe}
              status={clabeError ? { type: 'error', message: clabeError } : undefined}
              onChange={onChangeDepositClabe}
            />
            <TextInput
              label="Instagram para comprobantes"
              placeholder="@tu.salon"
              value={instagramHandle}
              onChange={onChangeInstagramHandle}
            />
          </Grid>
        </VStack>
      ) : (
        <VStack className="ad-subpanel" gap={1}>
          <HStack gap={2} align="center">
            <Wallet size={16} aria-hidden="true" />
            <Text weight="semibold" size="sm">
              Sin anticipo por ahora
            </Text>
          </HStack>
          <Text type="supporting" color="secondary">
            Puedes activarlo después cuando quieras desde Ajustes del salón.
          </Text>
        </VStack>
      )}
    </VStack>
  );
}
