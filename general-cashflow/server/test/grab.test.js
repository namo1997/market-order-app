import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignKasikornGrabStatementRows,
  findGrabSettlement,
  parseGrabDailyReportText,
  parseGrabTransactionReport
} from '../src/domain/grab.js';

test('Grab transaction report totals the transferred amount by store and sales date', () => {
  const csv = [
    'ชื่อร้าน,Merchant ID,รหัสร้านค้า,วันที่สร้าง,วันที่โอน,ยอด,ทั้งหมด',
    'ร้านคันคลอง,merchant-1,store-kk,1 Jul 2026 8:00 PM,2 Jul 2026 1:46 AM,1000,800.10',
    'ร้านคันคลอง,merchant-1,store-kk,1 Jul 2026 9:00 PM,2 Jul 2026 1:46 AM,500,400.20',
    'ร้านสันกำแพง,merchant-1,store-sk,1 Jul 2026 8:30 PM,2 Jul 2026 3:57 AM,900,700.30'
  ].join('\n');

  const groups = parseGrabTransactionReport(Buffer.from(csv));
  const settlement = findGrabSettlement({ groups, storeId: 'store-kk', receiptDate: '2026-07-01' });

  assert.equal(groups.length, 2);
  assert.equal(settlement.transactionCount, 2);
  assert.equal(settlement.grossAmount, 1500);
  assert.equal(settlement.netAmount, 1200.3);
  assert.equal(settlement.feeAmount, 299.7);
  assert.equal(settlement.transferDate, '2026-07-02');
});

test('Grab daily PDF text uses gross sales as the primary amount and resolves Kanklong store', () => {
  const report = parseGrabDailyReportText(
    'สมตํา Hello solao (ฮัลโหล โซลาว) รายรับท้ังหมด คางชําระ Grab THB 5,840.85 THB 0.00 ยอดรายการ VAT คาบริการของราน โปรโมชันราน คาคอมมิชชันและภาษีทั้งหมด คาคอมมิชชันเพิ่มเติม สวนลดคาจัดสงโดยราน การปรับรายได รายรับท้ังหมด คางชําระ Grab 6,771.00 0.00 0.00 -421.00 -1,142.83 -271.81 0.00 905.49 5,840.85 0.00 คําสั่งซื้อจากแอปฯ และเว็บไซต',
    'THGFIST000009lx-20260721.pdf'
  );

  assert.equal(report.storeId, 'c30f837b-0067-41ce-9d19-767cca330e94');
  assert.equal(report.salesDate, '2026-07-21');
  assert.equal(report.grossAmount, 6771);
  assert.equal(report.merchantPromotionAmount, 421);
  assert.equal(report.cashierAmount, 6350);
  assert.equal(report.netAmount, 5840.85);
  assert.equal(report.feeAmount, 509.15);
  assert.equal(report.commissionAndTaxAmount, 1142.83);
  assert.equal(report.additionalCommissionAmount, 271.81);
  assert.equal(report.incomeAdjustmentAmount, 905.49);
});

test('Grab reconciliation uses POS after merchant promotion and bank income after commissions', () => {
  const report = parseGrabDailyReportText(
    'รายรับท้ังหมด THB 65.00 ยอดรายการ VAT คาบริการของราน โปรโมชันราน คาคอมมิชชันและภาษีทั้งหมด คาคอมมิชชันเพิ่มเติม รายรับท้ังหมด คางชําระ Grab 100.00 0.00 0.00 -10.00 -20.00 -5.00 65.00 0.00 คําสั่งซื้อจากแอปฯ และเว็บไซต',
    'THGFIST000009lx-20260805.pdf'
  );

  assert.equal(report.grossAmount, 100);
  assert.equal(report.merchantPromotionAmount, 10);
  assert.equal(report.cashierAmount, 90);
  assert.equal(report.commissionAndTaxAmount, 20);
  assert.equal(report.additionalCommissionAmount, 5);
  assert.equal(report.feeAmount, 25);
  assert.equal(report.netAmount, 65);
  assert.equal(report.netAmount + report.feeAmount, report.cashierAmount);
});

test('Grab daily PDF keeps wrapped Thai headers aligned for San Kamphaeng reports', () => {
  const cases = [
    {
      name: '3-C6CELAM2TCAUVX-20260817.pdf',
      text: `รายรับทั้งหมด คางชําระ Grab คําสั่งซื้อทั้งหมด THB 6,913.09 THB 0.00 19 รายการ
        ยอดรายการ VAT คาบริการของ ราน โปรโมชัน ราน คาคอมมิชชันและภาษี ทั้งหมด
        คาคอมมิชชันเพิ่ม เติม คาธรรมเนียมการ ตลาด สวนลดคาจัดสงโดย ราน การปรับราย ได รายรับทั้งหมด คางชําระ Grab
        9,185.00 0.00 0.00 -289.00 -1,601.03 -237.94 -44.94 0.00 -99.00 6,913.09 0.00
        คําสั่งซื้อจากแอปฯ และเว็บไซต`,
      expected: { grossAmount: 9185, cashierAmount: 8896, netAmount: 6913.09, feeAmount: 1982.91 }
    },
    {
      name: '3-C6CELAM2TCAUVX-20260818.pdf',
      text: `รายรับทั้งหมด คางชําระ Grab คําสั่งซื้อทั้งหมด THB 4,509.53 THB 0.00 17 รายการ
        ยอดรายการ VAT คาบริการของ ราน โปรโมชัน ราน คาคอมมิชชันและภาษี ทั้งหมด
        คาคอมมิชชันเพิ่ม เติม คาธรรมเนียมการ ตลาด สวนลดคาจัดสงโดย ราน การปรับราย ได รายรับทั้งหมด คางชําระ Grab
        5,769.00 0.00 0.00 -331.00 -978.65 -145.46 -157.29 0.00 352.93 4,509.53 0.00
        คําสั่งซื้อจากแอปฯ และเว็บไซต`,
      expected: { grossAmount: 5769, cashierAmount: 5438, netAmount: 4509.53, feeAmount: 928.47 }
    }
  ];

  for (const sample of cases) {
    const report = parseGrabDailyReportText(sample.text, sample.name);
    assert.equal(report.storeId, 'ff32e3d6-5cea-4517-b543-4d7db1e528c6');
    assert.equal(report.grossAmount, sample.expected.grossAmount);
    assert.equal(report.cashierAmount, sample.expected.cashierAmount);
    assert.equal(report.netAmount, sample.expected.netAmount);
    assert.equal(report.feeAmount, sample.expected.feeAmount);
    assert.equal(report.outstandingAmount, 0);
  }
});

test('Grab daily PDF text keeps an unmapped store pending instead of rejecting its report', () => {
  const report = parseGrabDailyReportText(
    'ครัวโซลาว - ตลาดเจริญ เจริญ รายรับท้ังหมด คางชําระ Grab THB 0.00 THB 0.00 ยอดรายการ VAT 0.00 0.00',
    '3-C2LXJ3EVLNDDG6-20260721.pdf'
  );

  assert.equal(report.storeId, null);
  assert.equal(report.grossAmount, 0);
  assert.equal(report.netAmount, 0);
});

test('KBank Grab statement learns the two-store settlement order from exact report nets', () => {
  const makeRows = (date, early, late) => [
    { transactionDate: date, amount: early, rawPayload: { 'เวลา': '01:30' } },
    { transactionDate: date, amount: late, rawPayload: { 'เวลา': '03:30' } }
  ];
  const rows = [
    ...makeRows('2026-07-22', 100, 200),
    ...makeRows('2026-07-23', 110, 210),
    ...makeRows('2026-07-24', 120, 220),
    ...makeRows('2026-07-25', 130, 230)
  ];
  const evidenceByDate = {
    '2026-07-21': [
      { branchCode: 'KK', reportNetAmount: 100, hasSalesActivity: true },
      { branchCode: 'SK', reportNetAmount: 200, hasSalesActivity: true }
    ],
    '2026-07-22': [
      { branchCode: 'KK', reportNetAmount: 110, hasSalesActivity: true },
      { branchCode: 'SK', reportNetAmount: 210, hasSalesActivity: true }
    ],
    '2026-07-23': [
      { branchCode: 'KK', reportNetAmount: 120, hasSalesActivity: true },
      { branchCode: 'SK', reportNetAmount: 220, hasSalesActivity: true }
    ],
    '2026-07-24': [
      { branchCode: 'KK', reportNetAmount: null, hasSalesActivity: true },
      { branchCode: 'SK', reportNetAmount: null, hasSalesActivity: true }
    ]
  };

  const result = assignKasikornGrabStatementRows({ rows, evidenceByDate, month: '2026-07' });
  assert.deepEqual(result.verifiedSequence, ['KK', 'SK']);
  assert.equal(result.sequenceSupport, 3);
  const fallback = result.assignments.filter((item) => item.saleDate === '2026-07-24');
  assert.deepEqual(fallback.map((item) => [item.branchCode, item.row.amount, item.reason]), [
    ['KK', 130, 'VERIFIED_SETTLEMENT_ORDER'],
    ['SK', 230, 'VERIFIED_SETTLEMENT_ORDER']
  ]);
});

test('KBank Grab statement records a proven zero for the inactive branch', () => {
  const result = assignKasikornGrabStatementRows({
    month: '2026-07',
    rows: [{ transactionDate: '2026-07-03', amount: 6240.34, rawPayload: { 'เวลา': '01:30' } }],
    evidenceByDate: {
      '2026-07-02': [
        { branchCode: 'KK', reportNetAmount: null, hasSalesActivity: true },
        { branchCode: 'SK', reportNetAmount: null, hasSalesActivity: false }
      ]
    }
  });

  assert.equal(result.pending.length, 0);
  assert.deepEqual(result.assignments.map((item) => [item.branchCode, item.row?.amount ?? item.amount, item.reason]), [
    ['KK', 6240.34, 'ONLY_ACTIVE_BRANCH'],
    ['SK', 0, 'NO_DEPOSIT_AND_ZERO_SALES']
  ]);
});

test('KBank Grab statement keeps prior-month settlements pending', () => {
  const result = assignKasikornGrabStatementRows({
    month: '2026-07',
    rows: [{ transactionDate: '2026-07-01', amount: 7845.91, rawPayload: { 'เวลา': '01:24' } }],
    evidenceByDate: {}
  });
  assert.equal(result.assignments.length, 0);
  assert.equal(result.pending[0].reason, 'SALE_DATE_OUTSIDE_MONTH');
});

const octoberGrabSummary = (values = '12,301.00 0.00 0.00 -605.00 -2,104.96 -187.76 -770.44 0.00 8,632.84 0.00') =>
  `รายรับทั้งหมด THB 8,632.84 ยอดรายการ V A T คาบริการของ ราน โปรโมชัน ราน
   คาคอมมิชชันและภาษี ทั้งหมด คาคอมมิชชัน เพิ่มเติม คาธรรมเนียมการ ตลาด
   สวนลดคาจัดสงโดย ราน รายรับ ทั้งหมด คางชําระ Grab ${values} คําสั่งซื้อจากแอปฯ และเว็บไซต`;

test('October KK spaced VAT heading preserves every summary component', () => {
  const source = octoberGrabSummary();
  const report = parseGrabDailyReportText(source, 'THGFIST000009lx-20261023.pdf');
  assert.equal(report.grossAmount, 12301);
  assert.equal(report.cashierAmount, 11696);
  assert.equal(report.netAmount, 8632.84);
  assert.equal(report.feeAmount, 3063.16);
  assert.equal(report.merchantPromotionAmount, 605);
  assert.equal(report.commissionAndTaxAmount, 2104.96);
  assert.equal(report.additionalCommissionAmount, 187.76);
  assert.equal(report.marketingFeeAmount, 770.44);
  assert.match(report.text, /V A T/); // original extracted evidence remains unchanged
});

test('November KK store promotion with a spaced minus sign keeps the column count', () => {
  // THGFIST000009lx-20261115.pdf prints the store promotion as "- 1,100.00".
  const report = parseGrabDailyReportText(
    octoberGrabSummary('15,067.00 0.00 0.00 - 1,100.00 -2,513.69 -224.21 -839.97 0.00 10,389.13 0.00'),
    'THGFIST000009lx-20261115.pdf'
  );
  assert.equal(report.grossAmount, 15067);
  assert.equal(report.merchantPromotionAmount, 1100);
  assert.equal(report.cashierAmount, 13967);
  assert.equal(report.netAmount, 10389.13);
  assert.equal(report.feeAmount, 3577.87);
  assert.equal(report.commissionAndTaxAmount, 2513.69);
});

test('Grab still rejects a lone minus sign that is not followed by an amount', () => {
  assert.throws(
    () => parseGrabDailyReportText(
      octoberGrabSummary('15,067.00 0.00 0.00 - -2,513.69 -224.21 -839.97 0.00 10,389.13 0.00'),
      'THGFIST000009lx-20261115.pdf'
    ),
    (error) => error.statusCode === 422
  );
});

test('October SK layout without an additional-commission column preserves marketing fee', () => {
  const report = parseGrabDailyReportText(
    'รายรับทั้งหมด THB 7,925.69 ยอดรายการ V A T คาบริการของราน โปรโมชันราน คาคอมมิชชันและภาษีทั้งหมด คาธรรมเนียมการตลาด สวนลดคาจัดสงโดยราน รายรับทั้งหมด คางชําระ Grab 11,484.00 0.00 0.00 -544.00 -1,968.89 -1,045.42 0.00 7,925.69 0.00 คําสั่งซื้อจากแอปฯ และเว็บไซต',
    '3-C6CELAM2TCAUVX-20261013.pdf'
  );
  assert.equal(report.grossAmount, 11484);
  assert.equal(report.cashierAmount, 10940);
  assert.equal(report.netAmount, 7925.69);
  assert.equal(report.feeAmount, 3014.31);
  assert.equal(report.marketingFeeAmount, 1045.42);
  assert.equal(report.additionalCommissionAmount, 0);
});

test('Grab rejects incomplete, malformed or inconsistent recognized tables instead of using headline totals', () => {
  for (const source of [
    octoberGrabSummary().replace('-187.76 ', ''),
    octoberGrabSummary().replace('-770.44', 'unreadable'),
    octoberGrabSummary().replace(/-?[\d,]+\.\d{2}/g, 'unreadable'),
    octoberGrabSummary().replace('12,301.00', '12,301,000,000,000.00'),
    octoberGrabSummary().replace('12,301.00', '12,30.00'),
    octoberGrabSummary().replace('8,632.84 0.00 คําสั่ง', '8,600.84 0.00 คําสั่ง'),
    octoberGrabSummary().replace('คําสั่งซื้อจากแอปฯ และเว็บไซต', ''),
    'not a readable financial report'
  ]) assert.throws(() => parseGrabDailyReportText(source, 'THGFIST000009lx-20261023.pdf'), { statusCode: 422 });
});

test('Grab rejects impossible filename dates', () => {
  for (const date of ['20260230', '20261301', '20260010']) {
    assert.throws(() => parseGrabDailyReportText(octoberGrabSummary(), `THGFIST000009lx-${date}.pdf`), { statusCode: 422 });
  }
});
