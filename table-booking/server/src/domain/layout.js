// Default branch setup used to seed an empty database.
// Table numbers come from POS (ClickHouse dedetemp.ordertemplog.orderid) over the last
// 30 days (checked 10 Dec 2026). KK 60-79 are staff / Grab / takeaway tables and are
// excluded on purpose. POS zones map dedeorderonline.tableinfo.tablezone -> branch,
// because tableinfo has no branch column and both branches share one shop id.

const range = (a, b, skip = []) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i))
  .filter((n) => !skip.includes(n));

export const DEFAULT_SLOTS = [
  { time: '11:00', capacity: 30 },
  { time: '12:00', capacity: 40 },
  { time: '13:00', capacity: 30 },
  { time: '17:00', capacity: 40 },
  { time: '18:00', capacity: 40 },
  { time: '19:00', capacity: 30 }
];

export const DEFAULT_BRANCHES = [
  {
    code: 'KK',
    name: 'คันคลอง',
    fullName: 'โซลาว สาขาคันคลองชลประทาน',
    phone: '053-270190',
    image: 'kk',
    posZones: ['ZONE1', 'ZONE2', 'ZONE3', 'ZONE4', 'ZONE5'],
    tableGroups: [
      { label: '10–19', tables: range(10, 19, ['11']) },
      { label: '20–29', tables: range(20, 29, ['24']) },
      { label: '30–36', tables: range(30, 36) },
      { label: '40–49', tables: range(40, 49, ['42']) },
      { label: '50–59', tables: range(50, 59) }
    ]
  },
  {
    code: 'SK',
    name: 'บ้านเจ๊',
    fullName: 'โซลาวบ้านเจ๊ สันกำแพง',
    phone: '082-306-7253',
    image: 'sk',
    posZones: ['ZONE01', 'ZONE02', 'ZONE002'],
    tableGroups: [
      { label: '1–16', tables: range(1, 16, ['5']) },
      { label: '19–28', tables: range(19, 28) },
      { label: '29–50', tables: range(29, 50) },
      { label: 'VIP', tables: ['V10', 'V20', 'V26', 'V27', 'V28', 'V29', 'V36', 'V37', 'V38', 'V39'] }
    ]
  }
];

export const DEFAULT_BRANCH_SETTINGS = {
  onlineEnabled: true,
  advanceDays: 7,
  leadMinutes: 30,
  maxParty: 20,
  posAutoArrive: true,
  noShowMinutes: 30
};

// POS writes table names like "59 52" for KK zone 2; the booking app uses the last token.
export const normalizeTableNo = (value) => {
  const text = String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!text) return '';
  const parts = text.split(' ');
  const last = parts[parts.length - 1];
  if (/^V\s?\d+$/.test(text)) return text.replace(/\s/g, '');
  return /^0+\d+$/.test(last) ? String(Number(last)) : last;
};

export const normalizeZone = (value) => String(value ?? '').trim().toUpperCase();
