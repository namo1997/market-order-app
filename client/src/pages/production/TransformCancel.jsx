import { useEffect, useState } from 'react';
import { Modal } from '../../components/common/Modal';
import { inventoryAPI } from '../../api/inventory';
import { scaleIngredientQuantity } from './transformEditScale';

const formatQty = (value) => {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(3)));
};

const formatTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
};

// ยกเลิกรายการแปรรูป: เปิดแล้วโหลดพรีวิวเอง (เอาสินค้าออก/คืนวัตถุดิบ) ยืนยันปุ่มเดียว
export const TransformCancelModal = ({ row, onClose, onCancelled }) => {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!row?.id) return undefined;
    let ignore = false;
    setPreview(null);
    setError('');
    setLoading(true);
    inventoryAPI.previewProductionTransformCancel(row.id)
      .then((data) => {
        if (!ignore) setPreview(data);
      })
      .catch((err) => {
        if (!ignore) setError(err?.response?.data?.message || 'โหลดข้อมูลไม่สำเร็จ');
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [row?.id]);

  const handleConfirm = async () => {
    if (!row?.id || saving) return;
    try {
      setSaving(true);
      setError('');
      await inventoryAPI.cancelProductionTransform(row.id);
      await onCancelled?.();
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || 'ยกเลิกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const blocked = preview && !preview.can_cancel;

  return (
    <Modal isOpen={Boolean(row)} onClose={saving ? () => {} : onClose} title="ยกเลิกการผลิต" size="small">
      <div className="space-y-3" data-testid="transform-cancel-modal">
        {loading && <div className="text-sm text-gray-500">กำลังโหลด...</div>}

        {preview && (
          <>
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3">
              <p className="text-xs text-rose-700">เอาออกจากสต็อก</p>
              <p className="font-semibold text-gray-900">
                {preview.output.product_name}{' '}
                <span className="text-rose-700">−{formatQty(preview.output.quantity)} {preview.output.unit_label}</span>
              </p>
            </div>

            {preview.ingredients.length > 0 && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
                <p className="text-xs text-emerald-700 mb-1">คืนวัตถุดิบ</p>
                <ul className="space-y-0.5">
                  {preview.ingredients.map((item) => (
                    <li key={item.product_id} className="flex justify-between gap-2 text-sm">
                      <span className="text-gray-900">{item.product_name}</span>
                      <span className="font-semibold text-emerald-700 whitespace-nowrap">
                        +{formatQty(item.quantity)} {item.unit_label}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {blocked && (
              <p className="text-sm font-semibold text-rose-700">
                ยิงจัดของไปแล้ว {preview.packed_scans} ดวง ยกเลิกไม่ได้
              </p>
            )}
          </>
        )}

        {error && <p className="text-sm font-semibold text-rose-700">{error}</p>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="w-full px-4 py-3 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
          >
            ปิด
          </button>
          {!blocked && (
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!preview || saving}
              className="w-full px-4 py-3 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:bg-rose-300"
            >
              {saving ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิก'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};

// รายการที่ถูกยกเลิกในวันที่เลือก (จาง ๆ) ให้รู้ว่ารายการหายไปเพราะถูกยกเลิก โดยใคร
export const CancelledTransformList = ({ rows }) => {
  if (!rows?.length) return null;
  return (
    <div className="space-y-1 pt-1" data-testid="transform-cancelled-list">
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-gray-200 px-3 py-2 text-xs text-gray-500"
        >
          <span className="line-through truncate">
            {row.product_name} +{formatQty(row.output_quantity)} {row.unit_label}
          </span>
          <span className="whitespace-nowrap">
            ยกเลิก{row.cancelled_by_name ? ` · ${row.cancelled_by_name}` : ''} {formatTime(row.cancelled_at)}
          </span>
        </div>
      ))}
    </div>
  );
};


// ในหน้าต่างแก้ไข: แสดงวัตถุดิบที่จะถูกปรับตามจำนวนใหม่ (โหลดเอง ไม่ต้องกด)
export const EditIngredientPreview = ({ transactionId, oldQuantity, newQuantity }) => {
  const [ingredients, setIngredients] = useState([]);

  useEffect(() => {
    if (!transactionId) return undefined;
    let ignore = false;
    setIngredients([]);
    inventoryAPI.previewProductionTransformCancel(transactionId)
      .then((data) => {
        if (!ignore) setIngredients(Array.isArray(data?.ingredients) ? data.ingredients : []);
      })
      .catch(() => {
        if (!ignore) setIngredients([]);
      });
    return () => {
      ignore = true;
    };
  }, [transactionId]);

  if (ingredients.length === 0) return null;
  const valid = Number(newQuantity) > 0;
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3" data-testid="edit-ingredient-preview">
      <p className="text-xs text-gray-600 mb-1">วัตถุดิบที่ตัด</p>
      <ul className="space-y-0.5">
        {ingredients.map((item) => {
          const after = valid ? scaleIngredientQuantity(item.quantity, oldQuantity, newQuantity) : item.quantity;
          const changed = Math.abs(after - Number(item.quantity)) >= 0.005;
          return (
            <li key={item.product_id} className="flex justify-between gap-2 text-sm">
              <span className="text-gray-900">{item.product_name}</span>
              <span className="whitespace-nowrap">
                {changed && <span className="text-gray-400 line-through mr-1">{formatQty(item.quantity)}</span>}
                <span className={changed ? 'font-semibold text-blue-700' : 'text-gray-700'}>
                  {formatQty(after)} {item.unit_label}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
