import receivingAdminRoutes from './routes/receiving-admin.routes.js';
import receivingApExportRoutes from './routes/receiving-ap-export.routes.js';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFile } from 'fs/promises';
import pool from './config/database.js';

// โหลด environment variables
dotenv.config();

// Import routes
import authRoutes from './routes/auth.routes.js';
import productsRoutes from './routes/products.routes.js';
import ordersRoutes from './routes/orders.routes.js';
import adminRoutes from './routes/admin.routes.js';
import usersRoutes from './routes/users.routes.js';
import unitsRoutes from './routes/units.routes.js';
import suppliersRoutes from './routes/suppliers.routes.js';
import productGroupsRoutes from './routes/product-groups.routes.js';
import supplierMastersRoutes from './routes/supplier-masters.routes.js';
import branchesRoutes from './routes/branches.routes.js';
import departmentsRoutes from './routes/departments.routes.js';
import stockCheckRoutes from './routes/stock-check.routes.js';
import recipesRoutes from './routes/recipes.routes.js';
import unitConversionsRoutes from './routes/unit-conversions.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import aiRoutes from './routes/ai.routes.js';
import departmentProductsRoutes from './routes/department-products.routes.js';
import inventoryRoutes from './routes/inventory.routes.js';
import withdrawRoutes from './routes/withdraw.routes.js';
import productionPackingRoutes from './routes/production-packing.routes.js';
import productPackSizeRoutes from './routes/product-pack-size.routes.js';
import purchasePackRoutes from './routes/purchase-packs.routes.js';
import purchaseOrderRoutes from './routes/purchase-order.routes.js';
import productUnitSettingsRoutes from './routes/product-unit-settings.routes.js';
import generalPurchaseRoutes from './routes/general-purchase.routes.js';
import generalPurchaseAuthRoutes from './routes/general-purchase-auth.routes.js';
import accountingExportRoutes from './routes/accounting-export.routes.js';
import employeeRefsRoutes from './routes/employee-refs.routes.js';
import hrmsSalesRoutes from './routes/hrms-sales.routes.js';
import discordRoutes from './routes/discord.routes.js';
import lineChatbotRoutes from './routes/line-chatbot.routes.js';
import publicRoutes from './routes/public.routes.js';
import receivingDocumentsRoutes from './routes/receiving-documents.routes.js';
import receivingIssuesRoutes from './routes/receiving-issues.routes.js';
import receivingFollowupsRoutes from './routes/receiving-followups.routes.js';
import { initSyncJob } from './cron/syncJob.js';
import { initReceivingAutoJob } from './cron/receiving-auto-job.js';
import { initReceivingPushJob } from './cron/receiving-push-job.js';
import { startBackgroundJob } from './cron/background-jobs.js';
import receivingPushRoutes from './routes/receiving-push.routes.js';
import payablesRoutes from './routes/payables.routes.js';
import receivingRunnerRoutes from './routes/receiving-runner.routes.js';
import { APP_LAUNCHER_PATHS, toAppLauncherShell } from './utils/app-launcher-shell.js';

// สร้าง Express app
const app = express();
const PORT = process.env.PORT || 8000;
const HOST = process.env.HOST || '0.0.0.0';

// Middleware
const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const corsOriginSet = new Set(corsOrigins);
const allowLanCors =
  process.env.ALLOW_LAN_CORS === 'true' || process.env.NODE_ENV !== 'production';

const isPrivateLanOrigin = (origin) => {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;
    if (!host) return false;
    return (
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)
    );
  } catch (error) {
    return false;
  }
};

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests from tools (curl/postman) may not send origin
      if (!origin) {
        callback(null, true);
        return;
      }

      if (corsOriginSet.has(origin) || (allowLanCors && isPrivateLanOrigin(origin))) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    credentials: true
  })
);

// Discord interactions must read raw body for signature verification.
app.use('/api/discord', discordRoutes);
// LINE webhook must read raw body for signature verification.
app.use('/api/line', lineChatbotRoutes);
app.use('/api/receiving-admin', receivingAdminRoutes);
app.use('/api/receiving-export', receivingApExportRoutes);
app.use('/api/receiving-documents', receivingDocumentsRoutes);
app.use('/api/receiving-issues', receivingIssuesRoutes);
app.use('/api/receiving-followups', receivingFollowupsRoutes);
app.use('/api/receiving-push', receivingPushRoutes);
// ตัวอ่านบิลหน้ารับของบน iMac (19 ธ.ค. 69, RECEIVING_OCR_PROVIDER=imac): token ของตัวอ่าน อ่าน body เอง
app.use('/api/receiving-runner', receivingRunnerRoutes);
// วางบิลเจ้าหนี้ (11 ธ.ค. 69): อ่าน body เอง (รูปบิล ≤ 6 MB) จึงต้องอยู่ก่อน express.json ตัวกลาง
app.use('/api/payables', payablesRoutes);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'Server is running',
    timestamp: new Date().toISOString()
  });
});

app.get('/health/db', async (req, res) => {
  const startedAt = Date.now();
  try {
    await pool.query('SELECT 1');
    return res.json({
      success: true,
      message: 'Database is reachable',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      message: 'Database is unavailable',
      errorCode: error?.code || null,
      timestamp: new Date().toISOString()
    });
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/stock-check', stockCheckRoutes);
app.use('/api/recipes', recipesRoutes);
app.use('/api/unit-conversions', unitConversionsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/department-products', departmentProductsRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/withdraw', withdrawRoutes);
app.use('/api/production/packing', productionPackingRoutes);
app.use('/api/production/pack-sizes', productPackSizeRoutes);
app.use('/api/purchase-packs', purchasePackRoutes);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/product-unit-settings', productUnitSettingsRoutes);
app.use('/api/general-purchase-auth', generalPurchaseAuthRoutes);
app.use('/api/general-purchase', generalPurchaseRoutes);
app.use('/api/accounting-export', accountingExportRoutes);
app.use('/api/employee-refs', employeeRefsRoutes);
app.use('/api/sales-device', hrmsSalesRoutes);

// Master Data Routes (Admin Only checks inside routes)
app.use('/api/users', usersRoutes);
app.use('/api/units', unitsRoutes);
app.use('/api/suppliers', suppliersRoutes);
app.use('/api/product-groups', productGroupsRoutes);
app.use('/api/supplier-masters', supplierMastersRoutes);
app.use('/api/branches', branchesRoutes);
app.use('/api/departments', departmentsRoutes);

const serveClient = process.env.SERVE_CLIENT === 'true';

if (serveClient) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDist = path.join(__dirname, '../../client/dist');
  const clientAssets = path.join(clientDist, 'assets');

  // Serve hashed build assets with long cache
  app.use('/assets', express.static(clientAssets, {
    immutable: true,
    maxAge: '1y'
  }));

  // Serve other static files (do not auto-serve index.html)
  app.use(express.static(clientDist, {
    index: false,
    maxAge: '1h'
  }));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }

    // For unknown file paths (e.g. stale chunk names), return 404 instead of index.html
    if (path.extname(req.path)) {
      return res.status(404).json({
        success: false,
        message: 'Asset not found'
      });
    }

    // Prevent stale shell after deployment
    res.set('Cache-Control', 'no-store');
    if (APP_LAUNCHER_PATHS.has(req.path)) {
      return readFile(path.join(clientDist, 'index.html'), 'utf8')
        .then((html) => res.type('html').send(toAppLauncherShell(html)))
        .catch(next);
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
} else {
  // Root endpoint
  app.get('/', (req, res) => {
    res.json({
      success: true,
      message: 'Fresh Market Ordering System API',
      endpoints: {
        health: '/health',
        docs: 'See README.md'
      }
    });
  });
}

// Error handling
app.use(notFoundHandler);
app.use(errorHandler);

// Initialize scheduled cron jobs
startBackgroundJob('sales_sync', initSyncJob);
startBackgroundJob('receiving_push', initReceivingPushJob);
startBackgroundJob('receiving_auto', initReceivingAutoJob);

// Start server
app.listen(PORT, HOST, () => {
  console.log(`🚀 Server is running on http://${HOST}:${PORT}`);
  console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
});

export default app;
