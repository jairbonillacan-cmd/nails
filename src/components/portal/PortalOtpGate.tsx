'use client';

import { BrandIcon } from '@/components/brand/BrandIcon';
import type React from 'react';
import { useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Link } from '@astryxdesign/core/Link';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ShieldCheck } from 'lucide-react';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { useClientOtpFlow } from '@/lib/hooks/useClientOtpFlow';
import { useTurnstileChallenge } from '@/lib/hooks/useTurnstileChallenge';
import { formatMxPhoneDisplay } from '../booking/bookingHelpers';

interface PortalOtpGateProps {
  salonName: string;
  showDemoHint: boolean;
  turnstileSiteKey?: string | null;
  initialPhone?: string;
  infoMessage: string | null;
  onDismissInfo: () => void;
  onSetInfo: (message: string | null) => void;
  onLoadSnapshot: () => Promise<boolean>;
}

export function PortalOtpGate({
  salonName,
  showDemoHint,
  turnstileSiteKey = null,
  initialPhone = '',
  infoMessage,
  onDismissInfo,
  onSetInfo,
  onLoadSnapshot,
}: PortalOtpGateProps) {
  const turnstile = useTurnstileChallenge({
    siteKey: turnstileSiteKey,
    action: 'client_otp',
  });
  const otp = useClientOtpFlow(initialPhone ? formatMxPhoneDisplay(initialPhone) : '', {
    turnstileToken: turnstile.token,
    onResetTurnstile: turnstile.reset,
  });
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);

  const busy = otp.isBusy || loadingSnapshot;
  const errorMessage = snapshotError ?? otp.error;
  const formattedSentPhone = formatMxPhoneDisplay(otp.sentToPhone || otp.phone);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setSnapshotError(null);
    onSetInfo(null);
    const result = await otp.requestCode();
    if (!result.ok && otp.step === 'phone') {
      phoneInputRef.current?.focus();
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setSnapshotError(null);
    onSetInfo(null);
    const verified = await otp.verifyCode();
    if (!verified) {
      codeInputRef.current?.focus();
      return;
    }
    setLoadingSnapshot(true);
    try {
      const loaded = await onLoadSnapshot();
      if (!loaded) {
        setSnapshotError('Sesión iniciada, pero no pudimos cargar tus citas. Recarga la página.');
        return;
      }
      otp.setCode('');
    } finally {
      setLoadingSnapshot(false);
    }
  };

  return (
    <VStack gap={3} maxWidth={540} width="100%" className="pt-otp-wrap" style={{ marginInline: 'auto' }}>
      <SurfaceCard
        id="pt-login-title"
        headingLevel={2}
        title={otp.step === 'phone' ? 'Accede con tu WhatsApp' : 'Ingresa tu código'}
        subtitle={
          otp.step === 'phone'
            ? 'Sin contraseñas. Te mandamos un código temporal de 6 dígitos para proteger tu historial.'
            : otp.channel === 'email'
              ? 'Enviamos un código de 6 dígitos al correo asociado a tu número (válido 5 min).'
              : otp.channel === 'sms'
                ? `Enviamos un código de 6 dígitos por SMS al +52 ${formattedSentPhone} (válido 5 min).`
                : `Enviamos un código de 6 dígitos por WhatsApp al +52 ${formattedSentPhone} (válido 5 min).`
        }
        icon={<ShieldCheck size={20} aria-hidden="true" className="lk-cereza-text" />}
        padded
        className="pt-card fx-fade-up"
      >
        <VStack gap={4}>
          <HStack
            gap={4}
            wrap="wrap"
            align="center"
            className="pt-steps"
            aria-label="Pasos de verificación"
          >
            <Text
              type="supporting"
              className="pt-step"
              data-state={otp.step === 'phone' ? 'active' : 'done'}
            >
              01 · Tu WhatsApp
            </Text>
            <Text
              type="supporting"
              className="pt-step"
              data-state={otp.step === 'code' ? 'active' : 'pending'}
            >
              02 · Código de 6 dígitos
            </Text>
          </HStack>

          {snapshotError ? (
            <VStack id="pt-otp-error" gap={0}>
              <Banner
                status="error"
                role="alert"
                title="No pudimos cargar tus citas"
                description={snapshotError}
                isDismissable
                dismissLabel="Cerrar aviso"
                onDismiss={() => setSnapshotError(null)}
              />
            </VStack>
          ) : null}

          {infoMessage ? (
            <Banner
              status="info"
              role="status"
              title={infoMessage}
              isDismissable
              dismissLabel="Cerrar aviso"
              onDismiss={onDismissInfo}
            />
          ) : null}

          {otp.step === 'phone' ? (
            <form onSubmit={(e) => void handleRequestOtp(e)} noValidate>
              <VStack gap={4}>
                <TextInput
                  ref={phoneInputRef}
                  label="Tu WhatsApp"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  autoCapitalize="none"
                  hasAutoCorrect={false}
                  hasSpellCheck={false}
                  size="lg"
                  placeholder="222 412 3987"
                  startIcon={<Text weight="semibold">+52</Text>}
                  value={otp.phone}
                  onChange={(nextValue) => {
                    setSnapshotError(null);
                    otp.setPhone(formatMxPhoneDisplay(nextValue));
                  }}
                  isDisabled={busy}
                  isRequired
                  status={errorMessage ? { type: 'error', message: errorMessage } : undefined}
                  description={
                    showDemoHint
                      ? 'Modo de prueba: usa 222 412 3987 (Sofía Ramírez).'
                      : 'Usa el mismo número con el que agendaste tus citas.'
                  }
                />
                <HStack gap={2} wrap="wrap">
                  <Button
                    type="submit"
                    label="Enviar código de verificación"
                    variant="primary"
                    size="lg"
                    width="100%"
                    isLoading={busy}
                    className="fx-press"
                  />
                  {turnstile.isEnabled ? <VStack ref={turnstile.containerRef} align="center" width="100%" /> : null}
                  {showDemoHint ? (
                    <Button
                      type="button"
                      label="Usar teléfono demo (Sofía)"
                      variant="ghost"
                      size="md"
                      width="100%"
                      className="fx-press"
                      isDisabled={busy}
                      onClick={() => {
                        setSnapshotError(null);
                        otp.setPhone('222 412 3987');
                      }}
                    />
                  ) : null}
                </HStack>
              </VStack>
            </form>
          ) : (
            <form ref={otp.codeFormRef} onSubmit={(e) => void handleVerifyOtp(e)} noValidate>
              <VStack gap={4}>
                {otp.demoCode ? (
                  <Banner
                    status="info"
                    title={`Código de prueba local: ${otp.demoCode}`}
                    description="Visible solo en entorno de demostración sin WhatsApp Cloud."
                    endContent={
                      <Button
                        type="button"
                        label="Rellenar código demo"
                        variant="secondary"
                        size="sm"
                        className="fx-press"
                        isDisabled={busy}
                        onClick={() => {
                          setSnapshotError(null);
                          otp.fillDemoCode();
                        }}
                      />
                    }
                  />
                ) : null}

                <VStack gap={1.5} className="pt-otp-code">
                  <TextInput
                    ref={codeInputRef}
                    htmlName="portalOtpCode"
                    label="Código de 6 dígitos"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    enterKeyHint="done"
                    size="lg"
                    placeholder="••••••"
                    hasAutoFocus
                    hasAutoCorrect={false}
                    hasSpellCheck={false}
                    controlClassName="pt-otp-code-control"
                    value={otp.code}
                    onChange={(nextValue) => {
                      const clean = nextValue.replace(/\D/g, '').slice(0, 6);
                      setSnapshotError(null);
                      const wasIncomplete = otp.code.length < 6;
                      otp.setCode(clean);
                      if (clean.length === 6 && wasIncomplete && !busy) {
                        queueMicrotask(() => {
                          otp.codeFormRef.current?.requestSubmit();
                        });
                      }
                    }}
                    isDisabled={busy}
                    isRequired
                    status={errorMessage ? { type: 'error', message: errorMessage } : undefined}
                    statusVariant="detached"
                  />
                </VStack>

                <Button
                  type="submit"
                  label="Verificar y entrar"
                  variant="primary"
                  size="lg"
                  width="100%"
                  isLoading={busy}
                  isDisabled={busy}
                  className="fx-press"
                />

                <HStack justify="between" gap={2} wrap="wrap">
                  <Button
                    type="button"
                    label="Cambiar número"
                    variant="ghost"
                    size="md"
                    className="fx-press"
                    isDisabled={busy}
                    onClick={() => {
                      setSnapshotError(null);
                      onSetInfo(null);
                      otp.changePhone();
                    }}
                  />
                  <Button
                    type="button"
                    label="Reenviar código"
                    variant="ghost"
                    size="md"
                    className="fx-press"
                    isDisabled={busy}
                    onClick={(e) => void handleRequestOtp(e)}
                  />
                </HStack>
              </VStack>
            </form>
          )}
        </VStack>
      </SurfaceCard>

      <VStack gap={2} align="center">
        <HStack justify="center" align="center" gap={2} wrap="wrap">
          <Text type="supporting" color="secondary">
            ¿Primera vez en {salonName}?
          </Text>
          <Button
            label="Agendar mi primera cita"
            variant="ghost"
            size="md"
            className="fx-press"
            icon={<BrandIcon name="calendario" size={1.125} />}
            href="/reservar"
          />
        </HStack>
        <HStack justify="center" align="center" gap={1.5} wrap="wrap">
          <Text type="supporting" color="secondary">
            Tus datos están protegidos ·
          </Text>
          <Link href="/aviso-de-privacidad">Aviso de privacidad</Link>
        </HStack>
      </VStack>
    </VStack>
  );
}
