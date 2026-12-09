import express from 'express';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { listStockedProductsWithPacks, savePurchasePack } from '../models/stock-source.model.js';

// ขนาดบรรจุตอนซื้อ (ลัง/แพ็ค) ของสินค้าที่เก็บในสโตร์ — ตั้งได้เฉพาะผู้ดูแล (2026-12-09)
const router = express.Router();
router.use(authenticate, requireAdmin);

router.get('/', async (req, res, next) => {
  try {
    res.json({ success: true, data: await listStockedProductsWithPacks({ groupId: req.query.group_id }) });
  } catch (error) {
    next(error);
  }
});

router.put('/:productId', async (req, res, next) => {
  try {
    const result = await savePurchasePack({
      productId: req.params.productId,
      packSize: req.body?.pack_size,
      packUnitLabel: req.body?.pack_unit_label,
      userId: req.user?.id
    });
    if (result.status === 'not_found') return res.status(404).json({ success: false, message: result.message });
    if (result.status !== 'ok') return res.status(400).json({ success: false, message: result.message });
    res.json({ success: true, data: result.pack });
  } catch (error) {
    next(error);
  }
});

export default router;
