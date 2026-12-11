import * as inventoryModel from '../models/inventory.model.js';
import * as productionTransformConfigModel from '../models/production-transform-config.model.js';
import { convertIngredientsToBase } from '../models/product-usage-unit.model.js';
import * as settingsModel from '../models/settings.model.js';
import { withProductGroupAliases } from '../utils/product-group.js';
import pool from '../config/database.js';
import { getBranchById } from '../models/branch.model.js';
import { queryClickHouse } from '../services/clickhouse.service.js';
import { buildBangkokDateRangeSql, bangkokDateRangeToUtc } from '../utils/stock-ledger.js';
import * as transformCancelModel from '../models/production-transform-cancel.model.js';

const PRODUCTION_BRANCH_ID = 4;
const CLICKHOUSE_SHOP_ID =
  process.env.CLICKHOUSE_SHOP_ID || '2OJMVIo1Qi81NqYos3oDPoASziy';
const CLICKHOUSE_TZ_OFFSET = Number(process.env.CLICKHOUSE_TZ_OFFSET || 7);
const STOCK_ADJUSTMENT_PIN = String(process.env.STOCK_ADJUSTMENT_PIN || '').trim() ||
  (process.env.NODE_ENV === 'production' ? '' : '1997');
const SALES_SYNC_STATUS_KEY = 'sales_sync_retry_status';

const assertDepartmentWriteAccess = (departmentId, user) => {
  const id = Number(departmentId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw Object.assign(new Error('Invalid department ID'), { statusCode: 400 });
  }
  if (!['admin', 'super_admin'].includes(user?.role) &&
      (!user?.department_id || id !== Number(user.department_id))) {
    throw Object.assign(new Error('Access denied to this department'), { statusCode: 403 });
  }
};

const validateMovementNumbers = (productId, quantity) => {
  if (!Number.isSafeInteger(Number(productId)) || Number(productId) <= 0 ||
      !['number', 'string'].includes(typeof quantity) || String(quantity).trim() === '' ||
      !Number.isFinite(Number(quantity))) {
    throw Object.assign(new Error('Invalid product ID or quantity'), { statusCode: 400 });
  }
};

const toBoolean = (value) => {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  }
  return Boolean(value);
};

const escapeValue = (value) => String(value || '').replace(/'/g, "''");

export const canUseProductionTransform = (user) => {
  const isAdmin = ['admin', 'super_admin'].includes(user?.role);
  const isProductionDepartment = Boolean(user?.is_production_department);
  const isLegacyProductionBranch = Number(user?.branch_id) === PRODUCTION_BRANCH_ID;
  return isAdmin || isProductionDepartment || isLegacyProductionBranch;
};

const toProductionConfigErrorMessage = (error) => {
  switch (error?.message) {
    case 'DEPARTMENT_NOT_PRODUCTION':
      return 'เลือกได้เฉพาะแผนกฝ่ายผลิต';
    case 'INVALID_OUTPUT_PRODUCT':
      return 'ไม่พบสินค้าปลายทาง';
    case 'OUTPUT_PRODUCT_NOT_ALLOWED':
      return 'สินค้าปลายทางนี้ไม่ได้อยู่ในกลุ่มที่ผูกสำหรับแปรรูปของแผนกนี้';
    case 'BASE_INGREDIENT_REQUIRED':
      return 'กรุณาเลือกวัตถุดิบหลักอย่างน้อย 1 รายการ';
    case 'BASE_INGREDIENT_DUPLICATE_OUTPUT':
      return 'วัตถุดิบหลักต้องไม่ใช่สินค้าปลายทางตัวเดียวกัน';
    case 'BASE_INGREDIENT_NOT_FOUND':
      return 'ไม่พบวัตถุดิบหลักที่เลือก';
    case 'BASE_INGREDIENT_NOT_CONFIGURED':
      return 'สินค้านี้บังคับใช้วัตถุดิบหลัก แต่ยังไม่ได้ตั้งค่าวัตถุดิบหลัก';
    case 'BASE_INGREDIENT_REQUIRED_QTY_MISSING':
      return `กรุณากรอกจำนวนวัตถุดิบหลักให้ครบ: ${(error?.details || []).join(', ')}`;
    default:
      return null;
  }
};

const parseSalesSyncStatus = async () => {
  try {
    const raw = await settingsModel.getSetting(SALES_SYNC_STATUS_KEY, '');
    if (!raw) return null;
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (error) {
    return null;
  }
};

// ====================================
// Dashboard
// ====================================

/**
 * GET /api/inventory/dashboard
 * สรุปภาพรวมคลังสินค้า
 */
export const getDashboard = async (req, res, next) => {
  try {
    const { department_id, branch_id, start_date, end_date } = req.query;

    const filters = {};
    if (department_id) filters.departmentId = Number(department_id);
    if (branch_id) filters.branchId = Number(branch_id);
    if (start_date) filters.startDate = String(start_date);
    if (end_date) filters.endDate = String(end_date);

    const stats = await inventoryModel.getDashboardStats(filters);

    // ดึงสินค้าที่ต่ำกว่า Min
    const lowStockResult = await inventoryModel.getAllBalances({
      ...filters,
      lowStock: true
    });
    const lowStockItems = Array.isArray(lowStockResult?.data)
      ? lowStockResult.data
      : [];
    const salesSyncStatus = await parseSalesSyncStatus();

    res.json({
      success: true,
      data: {
        stats,
        low_stock_items: lowStockItems.slice(0, 10), // แสดงแค่ 10 รายการแรก
        sales_sync_status: salesSyncStatus
      }
    });
  } catch (error) {
    next(error);
  }
};

// ====================================
// Inventory Balance (ยอดคงเหลือ)
// ====================================

/**
 * GET /api/inventory/balance
 * ดึงยอดคงเหลือทั้งหมด
 */
export const getBalances = async (req, res, next) => {
  try {
    const {
      department_id,
      branch_id,
      product_id,
      supplier_id,
      product_group_id,
      low_stock,
      high_value_only,
      recipe_linked_only,
      include_pending_transfer,
      search,
      page,
      limit
    } = req.query;

    const filters = {};
    if (department_id) filters.departmentId = Number(department_id);
    if (branch_id) filters.branchId = Number(branch_id);
    if (product_id) filters.productId = Number(product_id);
    if (supplier_id || product_group_id) {
      filters.supplierId = Number(product_group_id ?? supplier_id);
    }
    if (low_stock === 'true') filters.lowStock = true;
    if (high_value_only === 'true') filters.highValueOnly = true;
    if (recipe_linked_only === 'true') filters.recipeLinkedOnly = true;
    if (include_pending_transfer === 'true') filters.includePendingTransfer = true;
    if (search) filters.search = search;
    if (page) filters.page = page;
    if (limit) filters.limit = limit;

    const result = await inventoryModel.getAllBalances(filters);

    res.json({
      success: true,
      data: withProductGroupAliases(result.data),
      count: result.data.length,
      pagination: result.pagination
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/inventory/balance/:productId/:departmentId
 * ดึงยอดคงเหลือของสินค้าในแผนก
 */
export const getBalance = async (req, res, next) => {
  try {
    const { productId, departmentId } = req.params;

    const balance = await inventoryModel.getBalance(
      Number(productId),
      Number(departmentId)
    );

    if (!balance) {
      return res.status(404).json({
        success: false,
        message: 'Balance not found'
      });
    }

    res.json({
      success: true,
      data: withProductGroupAliases(balance)
    });
  } catch (error) {
    next(error);
  }
};

// ====================================
// Stock Movements (การเคลื่อนไหว)
// ====================================

/**
 * GET /api/inventory/movements
 * ดึงประวัติการเคลื่อนไหว
 */
export const getMovements = async (req, res, next) => {
  try {
    const {
      product_id,
      department_id,
      branch_id,
      transaction_type,
      search,
      start_date,
      end_date,
      limit,
      offset
    } = req.query;

    const filters = {};
    if (product_id) filters.productId = Number(product_id);
    if (department_id) filters.departmentId = Number(department_id);
    if (branch_id) filters.branchId = Number(branch_id);
    if (transaction_type) filters.transactionType = transaction_type;
    if (search) filters.search = String(search).trim();
    if (start_date) filters.startDate = start_date;
    if (end_date) filters.endDate = end_date;
    if (limit) filters.limit = Number(limit);
    if (offset) filters.offset = Number(offset);

    const movements = await inventoryModel.getTransactions(filters);

    res.json({
      success: true,
      data: withProductGroupAliases(movements),
      count: movements.length
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/inventory/movements
 * บันทึกการเคลื่อนไหวสต็อก (Manual)
 */
export const createMovement = async (req, res, next) => {
  try {
    const {
      product_id,
      department_id,
      transaction_type,
      quantity,
      reference_type,
      reference_id,
      notes
    } = req.body;

    // Validation
    if (!product_id || !department_id || !transaction_type || quantity === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Product ID, Department ID, Transaction Type, and Quantity are required'
      });
    }

    assertDepartmentWriteAccess(department_id, req.user);
    validateMovementNumbers(product_id, quantity);

    const validTypes = ['receive', 'sale', 'adjustment', 'transfer_in', 'transfer_out', 'initial'];
    if (!validTypes.includes(transaction_type)) {
      return res.status(400).json({
        success: false,
        message: `Invalid transaction type. Must be one of: ${validTypes.join(', ')}`
      });
    }

    const result = await inventoryModel.createTransaction({
      product_id: Number(product_id),
      department_id: Number(department_id),
      transaction_type,
      quantity: Number(quantity),
      reference_type: reference_type || null,
      reference_id: reference_id || null,
      notes: notes || null,
      created_by: req.user?.id || null
    });

    res.status(201).json({
      success: true,
      data: withProductGroupAliases(result),
      message: 'Transaction created successfully'
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/inventory/movements/sale
 * ลบ transaction ประเภท sale ในช่วงวันที่ไทยที่ระบุ + reflow ledger/inventory_balance ใหม่
 * Body: start_date, end_date (YYYY-MM-DD)
 * ต้องเป็น admin เท่านั้น
 */
export const deleteSaleMovements = async (req, res, next) => {
  try {
    const { start_date, end_date, department_id } = req.body;

    if (!start_date || !end_date) {
      return res.status(400).json({
        success: false,
        message: 'กรุณาระบุ start_date และ end_date (YYYY-MM-DD)'
      });
    }

    // วันที่ไทย → ช่วง created_at (UTC) (INV-05)
    let dateRange;
    try {
      dateRange = buildBangkokDateRangeSql('created_at', start_date, end_date);
    } catch (rangeError) {
      return res.status(400).json({ success: false, message: rangeError.message });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      // SELECT ... FOR UPDATE ภายใน transaction เดียวกับ DELETE (INV-02)
      // แล้วลบด้วย id ที่เลือกไว้เท่านั้น กันลบรายการที่เพิ่งถูกแทรกระหว่างทาง
      let selectQuery = `
        SELECT id, product_id, department_id
        FROM inventory_transactions
        WHERE transaction_type = 'sale'
          AND ${dateRange.sql}
      `;
      const selectParams = [...dateRange.params];
      if (department_id) {
        selectQuery += ' AND department_id = ?';
        selectParams.push(Number(department_id));
      }
      selectQuery += ' ORDER BY id FOR UPDATE';

      const [transactions] = await connection.query(selectQuery, selectParams);

      if (transactions.length === 0) {
        await connection.commit();
        return res.json({
          success: true,
          message: 'ไม่พบรายการขายในช่วงวันที่ที่ระบุ',
          deleted: 0
        });
      }

      const ids = transactions.map((tx) => Number(tx.id));
      let deletedCount = 0;
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const [deleteResult] = await connection.query(
          `DELETE FROM inventory_transactions WHERE id IN (${chunk.map(() => '?').join(', ')})`,
          chunk
        );
        deletedCount += Number(deleteResult.affectedRows || 0);
      }

      // reflow ledger ของทุก (สินค้า, แผนก) ที่ถูกลบ: balance_before/after, inventory_balance
      // และ last_transaction_id จะถูกคำนวณใหม่จากรายการที่เหลือ (ไม่ชี้ไปแถวที่ถูกลบ)
      const reflowed = await inventoryModel.recalculateLedgerForPairs(
        connection,
        transactions.map((tx) => ({ productId: tx.product_id, departmentId: tx.department_id }))
      );

      await connection.commit();

      res.json({
        success: true,
        message: `ลบรายการขายออกเรียบร้อย และคำนวณยอดสต็อกใหม่แล้ว`,
        deleted: deletedCount,
        affected_keys: reflowed.size
      });
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
};

// ====================================
// Stock Card (บัตรคุมสต็อก)
// ====================================

/**
 * GET /api/inventory/stock-card/:productId/:departmentId
 * ดูประวัติรายสินค้า (บัตรคุมสต็อก)
 */
export const getStockCard = async (req, res, next) => {
  try {
    const { productId, departmentId } = req.params;
    const { start_date, end_date } = req.query;

    const filters = {};
    if (start_date) filters.startDate = start_date;
    if (end_date) filters.endDate = end_date;

    const transactions = await inventoryModel.getProductStockCard(
      Number(productId),
      Number(departmentId),
      filters
    );

    // ดึงข้อมูลสินค้า
    const balance = await inventoryModel.getBalance(
      Number(productId),
      Number(departmentId)
    );

    const balanceResult = await inventoryModel.getAllBalances({
      productId: Number(productId),
      departmentId: Number(departmentId)
    });
    const productInfo = Array.isArray(balanceResult?.data)
      ? (balanceResult.data[0] || null)
      : null;

    res.json({
      success: true,
      data: {
        product: withProductGroupAliases(productInfo),
        current_balance: balance?.quantity || 0,
        transactions: withProductGroupAliases(transactions)
      }
    });
  } catch (error) {
    next(error);
  }
};

// ====================================
// Stock Variance Report
// ====================================

/**
 * GET /api/inventory/variance-report
 * รายงานเปรียบเทียบยอดระบบ vs ยอดนับจริง
 */
export const getVarianceReport = async (req, res, next) => {
  try {
    const { date, department_id, branch_id, variance_only, high_value_only } = req.query;

    if (!date) {
      return res.status(400).json({
        success: false,
        message: 'Date is required'
      });
    }

    const filters = {};
    if (department_id) filters.departmentId = Number(department_id);
    if (branch_id) filters.branchId = Number(branch_id);
    if (variance_only === 'true') filters.showVarianceOnly = true;
    if (high_value_only === 'true') filters.highValueOnly = true;

    const report = await inventoryModel.getStockVarianceReport(date, filters);

    // คำนวณสรุป
    const summary = {
      total_items: report.length,
      items_with_variance: report.filter(r => r.variance !== 0).length,
      total_variance_value: report.reduce((sum, r) => {
        const variance = parseFloat(r.variance || 0);
        const price = parseFloat(r.default_price || 0);
        return sum + (variance * price);
      }, 0)
    };

    res.json({
      success: true,
      data: {
        date,
        summary,
        items: report
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/inventory/apply-adjustment
 * ปรับปรุงยอดคงเหลือตามการนับจริง
 */
export const applyAdjustment = async (req, res, next) => {
  try {
    const { date, department_id, product_ids, force_apply, pin } = req.body;

    if (!date || !department_id) {
      return res.status(400).json({
        success: false,
        message: 'Date and Department ID are required'
      });
    }

    assertDepartmentWriteAccess(department_id, req.user);
    const departmentId = Number(department_id);
    const forceApply = toBoolean(force_apply);
    const pinValue = String(pin || '').trim();

    if (process.env.NODE_ENV === 'production' && (!STOCK_ADJUSTMENT_PIN || STOCK_ADJUSTMENT_PIN === '1997')) {
      return res.status(503).json({ success: false, message: 'Stock adjustment PIN is not securely configured' });
    }
    if (pinValue !== STOCK_ADJUSTMENT_PIN) {
      return res.status(403).json({
        success: false,
        message: 'PIN สำหรับปรับปรุงยอดไม่ถูกต้อง'
      });
    }

    // Safety gate: ถ้ายังไม่ตัดยอดขายตามสูตรของวันนั้น ห้ามปรับยอดจากการนับจริง (ยกเว้น force_apply)
    const [[departmentRow]] = await pool.query(
      'SELECT id, branch_id FROM departments WHERE id = ? LIMIT 1',
      [departmentId]
    );
    if (!departmentRow) {
      return res.status(404).json({
        success: false,
        message: 'Department not found'
      });
    }

    const branchId = Number(departmentRow.branch_id);

    // ตรวจว่าแผนกนี้มี stock_check วันนั้นไหม
    // ถ้าไม่มีเลย → ไม่ต้อง block (ไม่มีอะไรจะ apply)
    const [[stockCheckCountRow]] = await pool.query(
      `SELECT COUNT(*) AS check_count
       FROM stock_checks
       WHERE department_id = ? AND check_date = ?`,
      [departmentId, date]
    );
    const hasStockCheck = Number(stockCheckCountRow?.check_count || 0) > 0;

    // ตรวจว่า product ในแผนกนี้ที่มี stock_check วันนั้น
    // เคยมี recipe_sale ตัดสต็อกมาแล้วหรือยัง (เฉพาะแผนกนี้)
    // date เป็นวันที่ไทย แต่ created_at เป็น UTC → เทียบเป็นช่วงเวลา (INV-05)
    let salesDateRange;
    try {
      salesDateRange = buildBangkokDateRangeSql('it.created_at', date);
    } catch (rangeError) {
      return res.status(400).json({ success: false, message: rangeError.message });
    }
    const [[localSalesSyncRow]] = await pool.query(
      `SELECT COUNT(*) AS synced_count
       FROM inventory_transactions it
       WHERE it.reference_type = 'recipe_sale'
         AND ${salesDateRange.sql}
         AND it.department_id = ?
         AND it.product_id IN (
           SELECT product_id FROM stock_checks
           WHERE department_id = ? AND check_date = ?
         )`,
      [...salesDateRange.params, departmentId, departmentId, date]
    );
    const localSalesSyncedCount = Number(localSalesSyncRow?.synced_count || 0);

    let clickhouseSalesCount = null;
    let clickhouseChecked = false;
    let clickhouseError = null;

    // ตรวจว่าแผนกนี้เคยมี stock_check transaction เคยถูก apply ไปแล้วหรือยัง
    // ถ้าไม่เคยเลย = แผนก/สาขาใหม่ที่เพิ่งเริ่มใช้ระบบ → ผ่าน safety gate ได้เลย
    const [[everAppliedRow]] = await pool.query(
      `SELECT COUNT(*) AS applied_count
       FROM inventory_transactions
       WHERE department_id = ? AND reference_type = 'stock_check'`,
      [departmentId]
    );
    const isFirstEverApply = Number(everAppliedRow?.applied_count || 0) === 0;

    // ตรวจ ClickHouse เฉพาะเมื่อมี stock_check, ยังไม่มี recipe_sale, และไม่ใช่ครั้งแรก
    if (hasStockCheck && localSalesSyncedCount === 0 && !isFirstEverApply) {
      const branch = await getBranchById(branchId);
      const clickhouseBranchId = String(branch?.clickhouse_branch_id || '').trim();

      if (clickhouseBranchId) {
        try {
          const salesSql = `
            SELECT count() AS sales_count
            FROM doc d
            WHERE d.shopid = '${escapeValue(CLICKHOUSE_SHOP_ID)}'
              AND d.transflag = 44
              AND d.iscancel = 0
              AND toDate(addHours(d.docdatetime, ${CLICKHOUSE_TZ_OFFSET})) = toDate('${escapeValue(date)}')
              AND d.branchid = '${escapeValue(clickhouseBranchId)}'
          `;
          const rows = await queryClickHouse(salesSql);
          clickhouseChecked = true;
          clickhouseSalesCount = Number(rows?.[0]?.sales_count || 0);
        } catch (error) {
          clickhouseChecked = true;
          clickhouseError = error?.message || String(error);
        }
      }
    }

    // block เฉพาะเมื่อ:
    // 1. ไม่ใช่ force_apply
    // 2. มี stock_check ในแผนกนี้วันนั้น
    // 3. ไม่ใช่ครั้งแรกที่แผนกนี้จะ apply (ถ้าเป็นครั้งแรก = สาขาใหม่ → ผ่านได้เลย)
    // 4. ยังไม่มี recipe_sale ตัดสต็อกสินค้าในแผนกนี้เลย
    // 5. ClickHouse พบว่ามีบิลขายอยู่จริง (แปลว่า sync ยังไม่ได้ทำ)
    const shouldBlockForSafety =
      !forceApply &&
      hasStockCheck &&
      !isFirstEverApply &&
      localSalesSyncedCount === 0 &&
      (
        (clickhouseChecked && clickhouseError) ||
        (clickhouseChecked && Number(clickhouseSalesCount || 0) > 0)
      );

    if (shouldBlockForSafety) {
      const detail = clickhouseError
        ? 'ตรวจสอบยอดขายจาก ClickHouse ไม่สำเร็จ'
        : `พบยอดขาย ${clickhouseSalesCount} รายการ แต่ยังไม่ตัดสต็อกขายเข้าคลัง`;
      return res.status(409).json({
        success: false,
        message: `ยังไม่ปลอดภัยในการปรับยอด: ${detail}. กรุณากด "ดึงตัดสต็อกขาย" ก่อน หรือส่ง force_apply=true หากยืนยัน`,
        data: {
          date,
          branch_id: branchId,
          local_sales_synced_count: localSalesSyncedCount,
          clickhouse_checked: clickhouseChecked,
          clickhouse_sales_count: clickhouseSalesCount,
          clickhouse_error: clickhouseError
        }
      });
    }

    const normalizedProductIds = Array.isArray(product_ids)
      ? product_ids
          .map((id) => Number(id))
          .filter((id) => Number.isFinite(id))
      : [];

    const result = await inventoryModel.applyStockAdjustment(
      date,
      departmentId,
      req.user?.id || null,
      {
        productIds: normalizedProductIds,
        allowReapply: true
      }
    );

    res.json({
      success: true,
      data: {
        ...result,
        sales_sync_check: {
          date,
          branch_id: branchId,
          local_sales_synced_count: localSalesSyncedCount,
          clickhouse_checked: clickhouseChecked,
          clickhouse_sales_count: clickhouseSalesCount,
          clickhouse_error: clickhouseError,
          forced: forceApply
        }
      },
      message:
        `Applied ${result.total_adjustments} adjustments successfully` +
        (Number(result.skipped_already_applied_count || 0) > 0
          ? ` (skipped ${result.skipped_already_applied_count} already applied)`
          : '')
    });
  } catch (error) {
    next(error);
  }
};

// ====================================
// Utilities
// ====================================

/**
 * POST /api/inventory/init-balance
 * ตั้งยอดเริ่มต้น (สำหรับ admin)
 */
export const initializeBalance = async (req, res, next) => {
  try {
    const { product_id, department_id, quantity } = req.body;

    if (!product_id || !department_id || quantity === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Product ID, Department ID, and Quantity are required'
      });
    }

    assertDepartmentWriteAccess(department_id, req.user);
    validateMovementNumbers(product_id, quantity);

    // quantity = ยอดเริ่มต้นที่ต้องการ (สัมบูรณ์) ไม่ใช่ส่วนต่าง (INV-07)
    // ระบบคำนวณ delta = ยอดที่ต้องการ - ยอดปัจจุบัน แล้วบันทึกเป็นรายการ 'initial'
    const targetQuantity = quantity === null || String(quantity).trim() === '' ? NaN : Number(quantity);
    if (!Number.isFinite(targetQuantity) || targetQuantity < 0) {
      return res.status(400).json({
        success: false,
        message: 'ยอดเริ่มต้นต้องเป็นตัวเลขที่ไม่ติดลบ'
      });
    }

    const result = await inventoryModel.setInitialBalance({
      product_id: Number(product_id),
      department_id: Number(department_id),
      quantity: targetQuantity,
      notes: 'ตั้งยอดเริ่มต้น',
      created_by: req.user?.id || null
    });

    res.status(result.changed ? 201 : 200).json({
      success: true,
      data: result,
      message: result.changed
        ? 'Initial balance set successfully'
        : 'ยอดคงเหลือเท่ากับยอดเริ่มต้นที่ระบุแล้ว ไม่มีการเปลี่ยนแปลง'
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/inventory/production/transform
 * แปรรูปวัตถุดิบเป็นสินค้าสำเร็จ
 */
export const createProductionTransform = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const {
      transform_date,
      department_id,
      output_product_id,
      output_quantity,
      ingredients,
      notes,
      confirm_over_stock
    } = req.body || {};

    const normalizedDepartmentId = Number(department_id);
    const userDepartmentId = Number(req.user?.department_id);
    const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);

    if (!isAdmin && Number.isFinite(userDepartmentId) && normalizedDepartmentId !== userDepartmentId) {
      return res.status(403).json({
        success: false,
        message: 'ไม่สามารถแปรรูปข้ามแผนกได้'
      });
    }

    if (!transform_date || !department_id || !output_product_id || output_quantity === undefined) {
      return res.status(400).json({
        success: false,
        message: 'transform_date, department_id, output_product_id and output_quantity are required'
      });
    }

    // วัตถุดิบที่กรอกเป็นหน่วยใช้ (เช่น มล.) แปลงเป็นหน่วยฐานก่อนตรวจและตัดสต๊อก
    const baseIngredients = await convertIngredientsToBase(Array.isArray(ingredients) ? ingredients : []);
    const resolvedIngredients = await productionTransformConfigModel.resolveProductionTransformIngredients({
      departmentId: normalizedDepartmentId,
      outputProductId: Number(output_product_id),
      outputQuantity: Number(output_quantity),
      ingredients: baseIngredients
    });

    const result = await inventoryModel.createProductionTransform({
      transformDate: String(transform_date),
      departmentId: normalizedDepartmentId,
      outputProductId: Number(output_product_id),
      outputQuantity: Number(output_quantity),
      ingredients: resolvedIngredients,
      notes: notes ? String(notes) : '',
      createdBy: req.user?.id || null,
      confirmOverStock: confirm_over_stock === true,
      allowedOutputGroupIds: Array.isArray(
        req.user?.allowed_product_group_ids ?? req.user?.allowed_supplier_ids
      )
        ? (req.user?.allowed_product_group_ids ?? req.user?.allowed_supplier_ids)
            .map((id) => Number(id))
            .filter((id) => Number.isFinite(id))
        : []
    });

    const hasInsufficientIngredients =
      Array.isArray(result?.insufficient_ingredients) &&
      result.insufficient_ingredients.length > 0;

    return res.status(201).json({
      success: true,
      data: result,
      message: hasInsufficientIngredients
        ? 'บันทึกการแปรรูปสินค้าเรียบร้อย (พบวัตถุดิบไม่พอ ระบบตัดติดลบให้แล้ว)'
        : 'บันทึกการแปรรูปสินค้าเรียบร้อย'
    });
  } catch (error) {
    if (error?.code === 'INGREDIENT_OVER_STOCK') {
      return res.status(409).json({
        success: false,
        code: error.code,
        message: error.message,
        over_stock: Array.isArray(error.details) ? error.details : []
      });
    }
    const message = toProductionConfigErrorMessage(error);
    if (message) {
      return res.status(error?.statusCode || 400).json({
        success: false,
        message
      });
    }
    next(error);
  }
};

export const getProductionTransformConfigs = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);
    const userDepartmentId = Number(req.user?.department_id);
    const requestedDepartmentId = Number(req.query?.department_id);
    const search = String(req.query?.search || '').trim();

    let targetDepartmentId = requestedDepartmentId;
    if (!isAdmin) {
      if (!Number.isFinite(userDepartmentId)) {
        return res.status(400).json({
          success: false,
          message: 'ไม่พบแผนกผู้ใช้งาน'
        });
      }
      if (Number.isFinite(requestedDepartmentId) && requestedDepartmentId !== userDepartmentId) {
        return res.status(403).json({
          success: false,
          message: 'ไม่สามารถดูการตั้งค่าข้ามแผนกได้'
        });
      }
      targetDepartmentId = userDepartmentId;
    }

    if (!Number.isFinite(targetDepartmentId) || targetDepartmentId <= 0) {
      return res.status(400).json({
        success: false,
        message: 'กรุณาระบุแผนกฝ่ายผลิต'
      });
    }

    const data = await productionTransformConfigModel.getProductionTransformConfigOverview({
      departmentId: targetDepartmentId,
      search
    });

    res.json({
      success: true,
      data
    });
  } catch (error) {
    const message = toProductionConfigErrorMessage(error);
    if (message) {
      return res.status(error?.statusCode || 400).json({
        success: false,
        message
      });
    }
    next(error);
  }
};

export const upsertProductionTransformConfig = async (req, res, next) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);
    if (!isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Admin only.'
      });
    }

    const {
      department_id,
      output_product_id,
      requires_base_ingredient,
      required_ingredient_product_ids
    } = req.body || {};

    if (!department_id || !output_product_id) {
      return res.status(400).json({
        success: false,
        message: 'department_id และ output_product_id จำเป็นต้องระบุ'
      });
    }

    const data = await productionTransformConfigModel.upsertProductionTransformProductConfig({
      departmentId: Number(department_id),
      outputProductId: Number(output_product_id),
      requiresBaseIngredient: Boolean(requires_base_ingredient),
      requiredIngredientProductIds: required_ingredient_product_ids,
      userId: req.user?.id || null
    });

    res.json({
      success: true,
      message: 'บันทึกการตั้งค่าสูตรแปรรูปเรียบร้อย',
      data
    });
  } catch (error) {
    const message = toProductionConfigErrorMessage(error);
    if (message) {
      return res.status(error?.statusCode || 400).json({
        success: false,
        message
      });
    }
    next(error);
  }
};

/**
 * GET /api/inventory/production/transform/history
 * ประวัติการแปรรูปสินค้า
 */
export const getProductionTransformHistory = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const {
      department_id,
      date,
      start_date,
      end_date,
      limit
    } = req.query || {};

    const userDepartmentId = Number(req.user?.department_id);
    const requestedDepartmentId = department_id ? Number(department_id) : null;
    const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);

    let normalizedDepartmentId = requestedDepartmentId;
    if (!isAdmin && Number.isFinite(userDepartmentId)) {
      if (Number.isFinite(requestedDepartmentId) && requestedDepartmentId !== userDepartmentId) {
        return res.status(403).json({
          success: false,
          message: 'ไม่สามารถดูประวัติข้ามแผนกได้'
        });
      }
      normalizedDepartmentId = userDepartmentId;
    }

    const filters = {};
    if (Number.isFinite(normalizedDepartmentId)) {
      filters.departmentId = normalizedDepartmentId;
    }

    if (date) {
      filters.startDate = String(date);
      filters.endDate = String(date);
    } else {
      if (start_date) filters.startDate = String(start_date);
      if (end_date) filters.endDate = String(end_date);
    }

    if (limit) {
      filters.limit = Number(limit);
    }

    const history = await inventoryModel.getProductionTransformHistory(filters);
    return res.json({
      success: true,
      data: history,
      count: history.length
    });
  } catch (error) {
    next(error);
  }
};

const transformActor = (req) => ({
  userId: req.user?.id || null,
  userDepartmentId: Number(req.user?.department_id),
  isAdmin: ['admin', 'super_admin'].includes(req.user?.role)
});

/**
 * GET /api/inventory/production/transform/:transactionId/cancel-preview
 * พรีวิวการยกเลิกรายการแปรรูป (สินค้าที่เอาออก + วัตถุดิบที่คืน + ยกเลิกได้ไหม)
 */
export const previewProductionTransformCancel = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    const { userDepartmentId, isAdmin } = transformActor(req);
    const data = await transformCancelModel.previewProductionTransformCancel({
      transactionId: req.params.transactionId,
      userDepartmentId,
      isAdmin
    });
    return res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/inventory/production/transform/:transactionId/cancel
 * ยกเลิกรายการแปรรูป: คืนวัตถุดิบ + เอาสินค้าที่ผลิตออก (เก็บสำเนาใน production_transform_cancellations)
 */
export const cancelProductionTransform = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    const data = await transformCancelModel.cancelProductionTransform({
      transactionId: req.params.transactionId,
      ...transformActor(req)
    });
    return res.json({ success: true, data, message: 'ยกเลิกรายการแปรรูปแล้ว' });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/inventory/production/transform/cancellations?date=YYYY-MM-DD&department_id=
 * รายการแปรรูปที่ถูกยกเลิก ตามวันที่ผลิต (เวลาไทย)
 */
export const getProductionTransformCancellations = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    const { userDepartmentId, isAdmin } = transformActor(req);
    const requested = req.query?.department_id ? Number(req.query.department_id) : null;
    let departmentId = requested;
    if (!isAdmin && Number.isFinite(userDepartmentId)) {
      if (Number.isFinite(requested) && requested !== userDepartmentId) {
        return res.status(403).json({ success: false, message: 'ไม่สามารถดูประวัติข้ามแผนกได้' });
      }
      departmentId = userDepartmentId;
    }
    const range = req.query?.date ? bangkokDateRangeToUtc(String(req.query.date)) : {};
    const data = await transformCancelModel.listProductionTransformCancellations({
      departmentId: Number.isFinite(departmentId) ? departmentId : null,
      startUtc: range.startUtc,
      endUtcExclusive: range.endUtcExclusive
    });
    return res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/inventory/production/transform/:transactionId
 * แก้ไขประวัติการแปรรูปสินค้า
 */
export const updateProductionTransform = async (req, res, next) => {
  try {
    if (!canUseProductionTransform(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const { transactionId } = req.params;
    const { output_quantity, notes } = req.body || {};

    const isAdmin = ['admin', 'super_admin'].includes(req.user?.role);
    const userDepartmentId = Number(req.user?.department_id);

    const result = await inventoryModel.updateProductionTransform({
      transactionId: Number(transactionId),
      outputQuantity: output_quantity,
      notes,
      userDepartmentId,
      isAdmin
    });

    return res.json({
      success: true,
      data: result,
      message: 'แก้ไขประวัติการแปรรูปเรียบร้อย'
    });
  } catch (error) {
    next(error);
  }
};

// ====================================
// Realtime Balance (ประมาณการ)
// ====================================

/**
 * GET /api/inventory/realtime-balance?department_id=X
 *
 * คืนยอดคงเหลือสินค้ามูลค่าสูงในแผนก พร้อม estimated_qty
 * estimated_qty = inventory_balance - ยอดขายวันนี้จาก ClickHouse ที่ยังไม่ได้ sync
 *
 * Logic:
 *  1. ดึง balances (highValueOnly) ของแผนกจาก MySQL
 *  2. ดึง barcodes ของสินค้าในแผนกจาก menu_recipes (barcode → product_id mapping)
 *  3. Query ClickHouse หายอดขายวันนี้ สำหรับ barcodes นั้น × branch
 *  4. ตรวจว่าแผนกนี้มีการ sync ไปแล้วในวันนี้หรือยัง
 *     - ถ้า sync แล้ว → estimated_qty = quantity (ไม่ต้องหักซ้ำ)
 *     - ถ้ายังไม่ sync → estimated_qty = quantity - deduction จาก ClickHouse
 *  5. Return พร้อม metadata: clickhouse_available, already_synced, as_of_date
 */
export const getRealtimeBalance = async (req, res, next) => {
  try {
    const departmentId = Number(req.query.department_id);
    const includePendingTransfer = String(req.query.include_pending_transfer || '').trim() === 'true';
    if (!departmentId) {
      return res.status(400).json({ success: false, message: 'department_id is required' });
    }

    // ── 1. ยอดคงเหลือปัจจุบันจาก MySQL ──────────────────────────────────────
    const balanceResult = await inventoryModel.getAllBalances({
      departmentId,
      highValueOnly: true,
      includePendingTransfer,
      limit: 500
    });
    const balances = balanceResult?.data ?? [];

    if (balances.length === 0) {
      return res.json({
        success: true,
        data: [],
        meta: { clickhouse_available: false, already_synced: false, as_of_date: null }
      });
    }

    // ── 2. ดึง branch ของแผนกนี้ ────────────────────────────────────────────
    const branchId = balances[0]?.branch_id;
    const branch = branchId ? await getBranchById(branchId) : null;
    const clickhouseBranchId = String(branch?.clickhouse_branch_id || '').trim();

    // วันปัจจุบัน (TH timezone)
    const now = new Date();
    const todayStr = new Date(now.getTime() + CLICKHOUSE_TZ_OFFSET * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    // ── 3. ตรวจว่าวันนี้ sync แล้วยัง ────────────────────────────────────────
    // ถ้ามี recipe_sale transaction วันนี้ใน department นี้ → sync แล้ว → ไม่ต้องหักซ้ำ
    const todayRange = buildBangkokDateRangeSql('created_at', todayStr);
    const [[syncedRow]] = await pool.query(
      `SELECT COUNT(*) AS cnt
       FROM inventory_transactions
       WHERE department_id = ?
         AND transaction_type = 'recipe_sale'
         AND ${todayRange.sql}`,
      [departmentId, ...todayRange.params]
    );
    const alreadySynced = Number(syncedRow?.cnt || 0) > 0;

    // ── 4. ถ้า sync แล้ว หรือไม่มี ClickHouse branch → คืน quantity ตรงๆ ──
    if (alreadySynced || !clickhouseBranchId) {
      const data = balances.map((b) => ({
        ...b,
        estimated_qty: parseFloat(b.quantity ?? 0),
        ch_deduction: 0,
        is_estimated: false
      }));
      return res.json({
        success: true,
        data: withProductGroupAliases(data),
        meta: {
          clickhouse_available: Boolean(clickhouseBranchId),
          already_synced: alreadySynced,
          as_of_date: todayStr
        }
      });
    }

    // ── 5. ดึง product_id → barcodes จาก menu_recipes ──────────────────────
    // หา product_id ทั้งหมดในแผนก
    const productIds = balances.map((b) => b.product_id);
    if (productIds.length === 0) {
      return res.json({ success: true, data: [], meta: { clickhouse_available: true, already_synced: false, as_of_date: todayStr } });
    }

    const placeholders = productIds.map(() => '?').join(',');

    // ดึง recipe items: product_id, barcode, quantity ต่อหน่วย
    // join menu_recipes (barcode) → menu_recipe_items (product_id, quantity, unit_id)
    const [recipeRows] = await pool.query(
      `SELECT
         mri.product_id,
         mr.menu_barcode AS barcode,
         mri.quantity    AS qty_per_sale,
         mri.unit_id,
         p.unit_id       AS product_unit_id
       FROM menu_recipe_items mri
       JOIN menu_recipes mr ON mr.id = mri.recipe_id AND mr.is_active = true
       JOIN products p ON p.id = mri.product_id
       WHERE mri.product_id IN (${placeholders})`,
      productIds
    );

    if (recipeRows.length === 0) {
      // ไม่มี recipe เลย → ไม่รู้จะหักยังไง คืน quantity ตรงๆ
      const data = balances.map((b) => ({
        ...b,
        estimated_qty: parseFloat(b.quantity ?? 0),
        ch_deduction: 0,
        is_estimated: false
      }));
      return res.json({
        success: true,
        data: withProductGroupAliases(data),
        meta: { clickhouse_available: true, already_synced: false, as_of_date: todayStr, note: 'no_recipe_found' }
      });
    }

    // สร้าง map: barcode → [ { product_id, qty_per_sale } ]
    const barcodeToIngredients = new Map();
    const barcodes = [];
    for (const row of recipeRows) {
      const bc = String(row.barcode || '').trim();
      if (!bc) continue;
      if (!barcodeToIngredients.has(bc)) {
        barcodeToIngredients.set(bc, []);
        barcodes.push(bc);
      }
      barcodeToIngredients.get(bc).push({
        product_id: row.product_id,
        qty_per_sale: parseFloat(row.qty_per_sale || 0)
      });
    }

    // ── 6. Query ClickHouse หายอดขายวันนี้ per barcode ─────────────────────
    let clickhouseAvailable = false;
    // map: product_id → total_deduction
    const deductionMap = new Map(); // product_id → number

    if (barcodes.length > 0) {
      try {
        const bcList = barcodes.map((b) => `'${escapeValue(b)}'`).join(', ');
        const salesSql = `
          SELECT dd.barcode,
                 sum(dd.qty) AS total_qty
          FROM doc d
          JOIN docdetail dd ON d.shopid = dd.shopid AND d.docno = dd.docno
          WHERE d.shopid = '${escapeValue(CLICKHOUSE_SHOP_ID)}'
            AND d.transflag = 44
            AND dd.transflag = 44
            AND d.iscancel  = 0
            AND toDate(addHours(d.docdatetime, ${CLICKHOUSE_TZ_OFFSET})) = toDate('${escapeValue(todayStr)}')
            AND d.branchid  = '${escapeValue(clickhouseBranchId)}'
            AND dd.barcode  IN (${bcList})
          GROUP BY dd.barcode
        `;

        const salesRows = await queryClickHouse(salesSql);
        clickhouseAvailable = true;

        // คำนวณ deduction ต่อ product_id
        for (const row of salesRows) {
          const bc = String(row.barcode || '').trim();
          const soldQty = parseFloat(row.total_qty || 0);
          const ingredients = barcodeToIngredients.get(bc) || [];
          for (const ing of ingredients) {
            const prev = deductionMap.get(ing.product_id) || 0;
            deductionMap.set(ing.product_id, prev + soldQty * ing.qty_per_sale);
          }
        }
      } catch (err) {
        // ClickHouse ล้มเหลว → คืน quantity ตรงๆ ไม่ error ทั้งหน้า
        clickhouseAvailable = false;
      }
    }

    // ── 7. Build response ────────────────────────────────────────────────────
    const data = balances.map((b) => {
      const current = parseFloat(b.quantity ?? 0);
      const deduction = deductionMap.get(b.product_id) || 0;
      const estimated = clickhouseAvailable ? current - deduction : current;
      return {
        ...b,
        estimated_qty: Math.max(estimated, 0),   // ไม่ให้ต่ำกว่า 0
        ch_deduction: deduction,
        is_estimated: clickhouseAvailable && deduction > 0
      };
    });

    return res.json({
      success: true,
      data: withProductGroupAliases(data),
      meta: {
        clickhouse_available: clickhouseAvailable,
        already_synced: false,
        as_of_date: todayStr
      }
    });
  } catch (error) {
    next(error);
  }
};
