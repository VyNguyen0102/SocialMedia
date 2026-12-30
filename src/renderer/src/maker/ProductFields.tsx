import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isProductValid,
  NO_FACTS,
  PRODUCT_FIELDS,
  PRODUCT_LIMITS,
  type ProductInput,
} from '../../../shared/maker/product';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { useLiveData } from '../useLiveData';

const ONE_LINE = ['name', 'audience', 'offer'];

export function ProductFields({
  product,
  onChange,
}: {
  product: ProductInput;
  onChange: (product: ProductInput) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const products = useLiveData('products:list', 'products:changed') ?? [];
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = products.find(({ id }) => id === product.id);
  const changed = PRODUCT_FIELDS.some(
    (field) => product[field].trim() !== (saved ?? NO_FACTS)[field],
  );

  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(t, err));
    }
  };
  const save = async (): Promise<void> => {
    onChange({ ...product, id: await call('products:save', product) });
  };
  const remove = async (): Promise<void> => {
    setDeleting(false);
    if (product.id === null) return;
    await call('products:delete', { id: product.id });
    onChange({ id: null, ...NO_FACTS });
  };

  return (
    <section className="panel" aria-label={t('maker.product.title')}>
      <h2>{t('maker.product.title')}</h2>
      <p className="muted">{t('maker.product.hint')}</p>
      {products.length > 0 && (
        <label className="field">
          <span>{t('maker.product.saved')}</span>
          <select
            value={product.id ?? ''}
            onChange={(event) =>
              onChange(
                products.find(({ id }) => id === event.target.value) ?? { id: null, ...NO_FACTS },
              )
            }
          >
            <option value="">{t('maker.product.new')}</option>
            {products.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {PRODUCT_FIELDS.map((field) => {
        const input = {
          value: product[field],
          maxLength: PRODUCT_LIMITS[field],
          placeholder: t(`maker.product.example.${field}`),
          onChange: (event: { target: { value: string } }) =>
            onChange({ ...product, [field]: event.target.value }),
        };
        return (
          <div key={field} className="field">
            <label htmlFor={`product-${field}`}>{t(`maker.product.${field}`)}</label>
            {ONE_LINE.includes(field) ? (
              <input id={`product-${field}`} {...input} />
            ) : (
              <textarea id={`product-${field}`} rows={3} {...input} />
            )}
          </div>
        );
      })}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button
          className="button"
          disabled={!changed || !isProductValid(product)}
          onClick={() => void run(save)}
        >
          {t('maker.product.save')}
        </button>
        {saved && (
          <button className="button" onClick={() => setDeleting(true)}>
            {t('maker.product.delete')}
          </button>
        )}
      </div>
      {deleting && saved && (
        <Dialog title={t('maker.product.delete')} onClose={() => setDeleting(false)}>
          <p>{t('maker.product.deleteConfirm', { name: saved.name })}</p>
          <div className="dialog-actions">
            <button className="button" onClick={() => setDeleting(false)}>
              {t('common.cancel')}
            </button>
            <button className="button danger" onClick={() => void run(remove)}>
              {t('common.delete')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
