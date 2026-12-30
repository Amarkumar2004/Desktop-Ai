'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { KeyProblem, keyInputOf, menuModels, readKeyModels, testModel, type KeyModels } from '@/lib/ai/providerClient';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';
import Dialog from './Dialog';
import ModelList from './ModelList';

/** Shows the models a saved key can use now, and lets the user pick another one. */
export default function ModelsDialog({ connection, onSave, onClose }: {
  connection: ProviderConnectionMetadata;
  onSave: (change: Partial<ProviderConnectionMetadata>) => Promise<void>;
  onClose: () => void;
}) {
  const [found, setFound] = useState<KeyModels | null>(null);
  const [problem, setProblem] = useState('');
  const [model, setModel] = useState(connection.selectedModel);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    readKeyModels({ ...keyInputOf(connection), test: false }, controller.signal).then(setFound, (reason: Error) => {
      if (controller.signal.aborted) return;
      // The models that were saved with the key are still better than none.
      setProblem(reason.message);
      setFound({ models: connection.availableModels.map((id) => ({ id })), recommended: '' });
    });
    return () => controller.abort();
  }, [connection]);

  const save = async () => {
    if (!found || saving) return;
    setSaving(true);
    setProblem('');
    try {
      let lastValidatedAt = connection.lastValidatedAt;
      if (model !== connection.selectedModel) {
        lastValidatedAt = await testModel({ ...keyInputOf(connection), model }).then(() => new Date().toISOString(), (reason) => {
          // A limit that is reached for now says nothing against the model.
          if (reason instanceof KeyProblem && reason.reason === 'busy') return undefined;
          throw reason;
        });
      }
      await onSave({ selectedModel: model, availableModels: menuModels(model, found.recommended, ...found.models.map(({ id }) => id)), lastValidatedAt });
      onClose();
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : 'The model could not be saved. Try again.');
      setSaving(false);
    }
  };

  const listed = found && !found.models.some(({ id }) => id === model) ? [{ id: model }, ...found.models] : found?.models;
  return (
    <Dialog title={`Models of ${connection.displayName || connection.providerLabel}`} onClose={onClose}>
      <div className="space-y-4">
        {listed ? <ModelList models={listed} value={model} recommended={found?.recommended} onChange={setModel} /> : (
          <p role="status" className="flex items-center gap-2 py-6 text-xs text-stone-600"><Loader2 className="h-4 w-4 animate-spin text-amber-600 motion-reduce:animate-none" aria-hidden /> Reading the list with your key</p>
        )}
        {problem && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900">{problem}</p>}
        <p className="text-[12px] text-stone-600">With Auto, SUSI takes this model first when it uses this key.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-100">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={!found || saving} className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-60">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}{saving ? 'Testing the model' : 'Save'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
