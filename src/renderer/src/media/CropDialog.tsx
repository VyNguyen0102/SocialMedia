import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactCrop, type PercentCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import {
  centeredRegion,
  CROP_PRESETS,
  isUpscaled,
  type CropPreset,
  type CropRegion,
} from '../../../shared/media/crop';
import { mediaUrl, type MediaItem } from '../../../shared/media/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

const FREE = 'free';

export function CropDialog({
  item,
  onSaved,
  onClose,
}: {
  item: MediaItem;
  /** reused: the library already had the same image. */
  onSaved: (item: MediaItem, reused: boolean) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const start = (preset: CropPreset | undefined): PercentCrop => {
    const { x, y, width, height } = centeredRegion(item, preset ?? item);
    return {
      ...{ unit: '%', x: (x / item.width) * 100, y: (y / item.height) * 100 },
      ...{ width: (width / item.width) * 100, height: (height / item.height) * 100 },
    };
  };
  const [presetId, setPresetId] = useState(CROP_PRESETS[0]?.id ?? FREE);
  const preset = CROP_PRESETS.find(({ id }) => id === presetId);
  const [crop, setCrop] = useState(() => start(preset));
  const [animated, setAnimated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call('media:isAnimated', { id: item.id }).then(setAnimated, (err: unknown) =>
      setError(errorText(t, err)),
    );
  }, [item.id, t]);

  const region: CropRegion = {
    ...{ x: (crop.x * item.width) / 100, y: (crop.y * item.height) / 100 },
    ...{ width: (crop.width * item.width) / 100, height: (crop.height * item.height) / 100 },
  };
  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const result = await call('media:crop', {
        ...{ id: item.id, presetId: preset?.id ?? null, region },
      });
      if (result.status !== 'rejected') return onSaved(result.item, result.status === 'duplicate');
      setError(t(`media.reject.${result.reason}`));
    } catch (err) {
      setError(errorText(t, err));
    }
    setSaving(false);
  };

  return (
    <Dialog title={t('crop.title')} onClose={onClose}>
      <label className="field">
        <span>{t('crop.preset')}</span>
        <select
          value={presetId}
          onChange={(event) => {
            setPresetId(event.target.value);
            setCrop(start(CROP_PRESETS.find(({ id }) => id === event.target.value)));
          }}
        >
          {CROP_PRESETS.map(({ id, platform, shape, width, height }) => (
            <option key={id} value={id}>
              {platform} · {t(`crop.shape.${shape}`)} ({width}×{height})
            </option>
          ))}
          <option value={FREE}>{t('crop.free')}</option>
        </select>
      </label>
      <ReactCrop
        className="cropper"
        crop={crop}
        keepSelection
        {...(preset && { aspect: preset.width / preset.height })}
        onChange={(_pixels, percent) => setCrop(percent)}
      >
        <img src={mediaUrl(item)} alt={item.originalName} />
      </ReactCrop>
      <p className="muted" data-testid="crop-size">
        {Math.round(region.width)}×{Math.round(region.height)}
      </p>
      {preset && isUpscaled(region, preset) && <p className="warning-text">{t('crop.upscaled')}</p>}
      {animated && <p className="warning-text">{t('crop.firstFrame')}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {t('crop.save')}
        </button>
      </div>
    </Dialog>
  );
}
