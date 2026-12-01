'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Save } from 'lucide-react';
import { FormDialog } from '@/components/ui/FormDialog';
import {
  FORM_SUBMIT_OK,
  formSubmitResultFromFetch,
  type FormSubmitResult,
} from '@/lib/forms/form-submit';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { ServiceCategory } from '@/lib/types';

interface CategoryManagerDialogProps {
  isOpen: boolean;
  categories: ServiceCategory[];
  onOpenChange: (open: boolean) => void;
  onSaved: () => Promise<void>;
}

export function CategoryManagerDialog({
  isOpen,
  categories,
  onOpenChange,
  onSaved,
}: CategoryManagerDialogProps) {
  const ordered = categories.toSorted((a, b) => a.displayOrder - b.displayOrder);
  const [names, setNames] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const edited = ordered.filter((cat) => {
    const draft = names[cat.id];
    return draft !== undefined && draft.trim() !== cat.name;
  });
  const changed = edited.filter((cat) => (names[cat.id] ?? '').trim().length >= 2);
  const invalidIds = new Set(edited.filter((cat) => (names[cat.id] ?? '').trim().length < 2).map((cat) => cat.id));
  const hasNew = newName.trim().length >= 2;
  const isNewInvalid = newName.trim().length > 0 && !hasNew;
  const hasNoChanges = edited.length === 0 && newName.trim().length === 0;
  const nameRuleError = 'Escribe al menos 2 letras.';

  const reset = () => {
    setNames({});
    setNewName('');
    setShowErrors(false);
  };

  const save = async (): Promise<FormSubmitResult> => {
    for (const cat of changed) {
      const result = await fetchJsonWithTimeout('/api/admin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'category',
          data: { id: cat.id, name: (names[cat.id] ?? cat.name).trim() },
        }),
      });
      if (!result.ok) {
        return formSubmitResultFromFetch(result, 'No se pudo renombrar la categoría.');
      }
    }
    if (hasNew) {
      const result = await fetchJsonWithTimeout('/api/admin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'category',
          data: { name: newName.trim(), displayOrder: ordered.length },
        }),
      });
      if (!result.ok) {
        return formSubmitResultFromFetch(result, 'No se pudo crear la categoría.');
      }
    }
    await onSaved();
    reset();
    return FORM_SUBMIT_OK;
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) reset();
        onOpenChange(open);
      }}
      title="Categorías del menú"
      subtitle="Así se agrupan tus servicios en tu página. Cambia un nombre o agrega una nueva."
      width="min(30rem, 94vw)"
      submitFooter={{
        formId: 'category-manager-form',
        submitLabel: 'Guardar',
        submitIcon: <Save size={15} aria-hidden="true" />,
        hasNoChanges,
      }}
    >
      {(controls) => (
        <form
          id="category-manager-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (invalidIds.size > 0 || isNewInvalid) {
              setShowErrors(true);
              return;
            }
            controls.submit(save);
          }}
        >
          <VStack gap={3}>
            {ordered.map((cat, index) => (
              <TextInput
                key={cat.id}
                label={`Categoría ${index + 1}`}
                value={names[cat.id] ?? cat.name}
                status={
                  showErrors && invalidIds.has(cat.id)
                    ? { type: 'error', message: nameRuleError }
                    : undefined
                }
                onChange={(v) => setNames((prev) => ({ ...prev, [cat.id]: v }))}
                isDisabled={controls.isSubmitting}
              />
            ))}
            <TextInput
              label="Nueva categoría"
              placeholder="Ejemplo: Pestañas"
              value={newName}
              status={showErrors && isNewInvalid ? { type: 'error', message: nameRuleError } : undefined}
              onChange={setNewName}
              isOptional
              isDisabled={controls.isSubmitting}
            />
          </VStack>
        </form>
      )}
    </FormDialog>
  );
}
