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

// Rounds every 30 minutes from 11:00 to one hour before closing (owner, 11 Dec 2026).
// Seats are counted per round (owner chose this over counting people still seated).
const halfHourly = (from, to, capacity, days = null) => {
  const out = [];
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  for (let m = toMin(from); m <= toMin(to); m += 30) {
    out.push({ time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, capacity, days });
  }
  return out;
};
export const DEFAULT_BRANCH_SLOTS = {
  // KK closes 21:00 Mon–Thu, 22:00 Fri–Sun
  KK: [...halfHourly('11:00', '20:00', 20), ...halfHourly('20:30', '21:00', 20, [5, 6, 0])],
  // SK kitchen closes 20:00
  SK: halfHourly('11:00', '19:30', 20)
};

export const DEFAULT_BRANCHES = [
  {
    code: 'KK',
    name: 'คันคลอง',
    fullName: 'โซลาว สาขาคันคลองชลประทาน',
    phone: '053-270190',
    image: 'kk',
    // Address / hours / map pin from Google Maps "ส้มตำ โซลาว คลองชลประทาน" (checked 10 Dec 2026).
    info: {
      address: '122/19 หมู่ 6 ถ.คลองชลประทาน ต.สุเทพ อ.เมืองเชียงใหม่ เชียงใหม่ 50200',
      hours: [
        { days: [1, 2, 3, 4], open: '10:30', close: '21:00' },
        { days: [5, 6, 0], open: '10:30', close: '22:00' }
      ],
      kitchenClose: '',
      lat: 18.766902,
      lng: 98.9494076,
      features: ['ห้องแอร์', 'สวนนั่งกลางแจ้ง', 'สนามเด็กเล่น'],
      photos: ['kk-venue-1', 'kk-venue-2', 'kk-venue-3']
    },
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
    fullName: 'โซลาวบ้านเจ๊ สาขาต้นเปา สันกำแพง',
    phone: '082-306-7253',
    image: 'sk',
    // Address / map pin from Google Maps "โซลาวบ้านเจ๊ สาขาต้นเปา สันกำแพง"; hours from the
    // page bio "ร้านเปิดทุกวัน 10.30 - 21.00 น. ครัวปิด 20.00 น." (Google still says 20:00).
    info: {
      address: '121/470 ต.ต้นเปา อ.สันกำแพง เชียงใหม่ 50130',
      hours: [{ days: [0, 1, 2, 3, 4, 5, 6], open: '10:30', close: '21:00' }],
      kitchenClose: '20:00',
      lat: 18.761113,
      lng: 99.0600312,
      features: ['ที่นั่งด้านนอก รับลมธรรมชาติ', 'มุมถ่ายรูป'],
      photos: ['sk-venue-1', 'sk-venue-2']
    },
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
  advanceUntil: null, // 'YYYY-MM-DD': customers may book at least up to this date
  leadMinutes: 30,
  maxParty: 20,
  posAutoArrive: true,
  noShowMinutes: 30,
  staffOverbook: false, // staff may take a phone booking past the seat count
  notice: '' // short message shown on the customer page, empty = none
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
