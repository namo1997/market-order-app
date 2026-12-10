import { bangkokParts } from './time.js';

// Sample bookings for local preview (memory store only). Never runs against MySQL.
export const seedDemoBookings = async (store, now) => {
  const date = bangkokParts(now).date;
  const add = (branch, time, name, party, phone, source, extra = {}) => store.createBooking({
    branch, date, time, name, party, phone, source, status: 'booked', tableNo: '',
    code: `${branch}-D${Math.random().toString(36).slice(2, 5).toUpperCase()}`, cancelToken: '', createdBy: 'demo', ...extra
  }, () => {});
  await add('KK', '12:00', 'คุณแอน', 4, '0812345567', 'link', { status: 'arrived', tableNo: '14', arrivedVia: 'staff' });
  await add('KK', '12:00', 'คุณบอส', 2, '0621189930', 'link');
  await add('KK', '17:00', 'ทีมโรงพยาบาล', 10, '053221400', 'phone', { tableNo: '43' });
  await add('KK', '18:00', 'คุณมิว', 3, '0956601298', 'link', { tableNo: '22' });
  await add('KK', '18:00', 'คุณต้น', 4, '0864470021', 'phone');
  await add('KK', '19:00', 'คุณเจน', 2, '0973028841', 'link');
  await add('KK', '19:00', 'คุณนุ่น', 6, '0815529013', 'link');
  await add('SK', '18:00', 'คุณเก่ง', 8, '0913375520', 'link', { tableNo: 'V20' });
  await add('SK', '19:00', 'คุณฝน', 5, '0921187745', 'link');
};
