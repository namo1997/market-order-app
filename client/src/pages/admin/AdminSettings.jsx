import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Layout } from '../../components/layout/Layout';
import { useAuth } from '../../contexts/AuthContext';

export const AdminSettings = () => {
    const { state } = useLocation();
    const [query, setQuery] = useState(state?.settings?.query || '');
    const [category, setCategory] = useState(state?.settings?.category || '');
    const { isSuperAdmin } = useAuth();


    const iconPaths = {
        users: [
            'M17 20h5v-2a4 4 0 00-4-4h-1',
            'M9 20H4v-2a4 4 0 014-4h1',
            'M12 8a4 4 0 10-8 0 4 4 0 008 0z',
            'M20 8a4 4 0 10-8 0 4 4 0 008 0z'
        ],
        box: [
            'M21 8l-9-5-9 5 9 5 9-5z',
            'M3 8v8l9 5 9-5V8',
            'M12 13v8'
        ],
        truck: [
            'M3 7h11v7H3z',
            'M14 10h4l3 3v1h-7',
            'M7 17a2 2 0 104 0 2 2 0 00-4 0z',
            'M17 17a2 2 0 104 0 2 2 0 00-4 0z'
        ],
        scale: [
            'M12 4v16',
            'M6 6h12',
            'M6 6l-3 6h6l-3-6z',
            'M18 6l-3 6h6l-3-6z',
            'M8 20h8'
        ],
        home: [
            'M3 10l9-7 9 7',
            'M5 10v10h5v-6h4v6h5V10'
        ],
        briefcase: [
            'M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2',
            'M3 7h18v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7z',
            'M3 12h18'
        ],
        layers: [
            'M12 3l9 5-9 5-9-5 9-5z',
            'M21 12l-9 5-9-5',
            'M21 17l-9 5-9-5'
        ],
        'shopping-cart': [
            'M3 4h2l2 10h10l2-6H7',
            'M9 20a1 1 0 100-2 1 1 0 000 2z',
            'M17 20a1 1 0 100-2 1 1 0 000 2z'
        ],
        clipboard: [
            'M9 4h6a2 2 0 012 2v2H7V6a2 2 0 012-2z',
            'M7 8h10v12a2 2 0 01-2 2H9a2 2 0 01-2-2V8z',
            'M9 12h6',
            'M9 16h6'
        ],
        calculator: [
            'M7 3h10a2 2 0 012 2v14a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2z',
            'M8 7h8',
            'M8 11h2',
            'M12 11h2',
            'M16 11h2',
            'M8 15h2',
            'M12 15h2',
            'M16 15h2'
        ],
        chart: [
            'M4 19h16',
            'M6 17V9',
            'M12 17V5',
            'M18 17v-6'
        ],
        bell: [
            'M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5',
            'M9 17a3 3 0 006 0'
        ]
    };

    const menus = [
        {
            title: 'จัดการผู้ใช้งาน',
            icon: 'users',
            category: 'ทีมและสาขา',
            description: 'บัญชีผู้ใช้ ตำแหน่ง และสังกัด',
            path: '/admin/settings/users',
            color: 'bg-blue-100 text-blue-600',
            templateId: 'users'
        },
        {
            title: 'จัดการสินค้า',
            icon: 'box',
            category: 'สินค้าและหน่วย',
            description: 'ข้อมูลสินค้า รหัส และหน่วยนับ',
            path: '/admin/settings/products',
            color: 'bg-green-100 text-green-600',
            templateId: 'products'
        },
        {
            title: 'จัดการกลุ่มสินค้า',
            icon: 'truck',
            category: 'สินค้าและหน่วย',
            description: 'กลุ่มที่ใช้สั่งซื้อและสิทธิ์รับสินค้า',
            path: '/admin/settings/product-groups',
            color: 'bg-purple-100 text-purple-600',
            templateId: 'suppliers'
        },
        {
            title: 'จัดการซัพพลายเออร์',
            icon: 'truck',
            category: 'จัดซื้อและผู้ขาย',
            description: 'รายชื่อผู้ขาย บัญชี และสินค้าที่จัดส่ง',
            path: '/admin/settings/suppliers',
            color: 'bg-indigo-100 text-indigo-600'
        },
        {
            title: 'ตั้งค่าสั่งตรงผู้ขาย (หลังเวลา)',
            icon: 'bell',
            category: 'จัดซื้อและผู้ขาย',
            path: '/admin/settings/direct-order-rules',
            color: 'bg-cyan-100 text-cyan-700',
            description: 'กำหนดสินค้า cutoff และ LINE Group ID สำหรับสั่งตรงอัตโนมัติ'
        },
        {
            title: 'ตั้งค่าหน่วยสินค้า',
            icon: 'scale',
            category: 'สินค้าและหน่วย',
            path: '/admin/settings/product-units',
            color: 'bg-lime-100 text-lime-700',
            description: 'รวมหน่วยฐาน หน่วยซื้อจากซัพ และหน่วยนับสต๊อกในหน้าเดียว'
        },
        {
            title: 'จัดการหน่วยนับ',
            icon: 'scale',
            category: 'สินค้าและหน่วย',
            path: '/admin/settings/units',
            color: 'bg-yellow-100 text-yellow-600',
            templateId: 'units'
        },
        {
            title: 'จัดการสาขา',
            icon: 'home',
            category: 'ทีมและสาขา',
            path: '/admin/settings/branches',
            color: 'bg-orange-100 text-orange-600',
            templateId: 'branches'
        },
        {
            title: 'จัดการแผนก',
            icon: 'briefcase',
            category: 'ทีมและสาขา',
            path: '/admin/settings/departments',
            color: 'bg-pink-100 text-pink-600',
            templateId: 'departments'
        },
        {
            title: 'ผูกสาขากับพื้นที่เก็บ',
            icon: 'layers',
            category: 'สต๊อกและการผลิต',
            path: '/admin/settings/withdraw-source-mappings',
            color: 'bg-amber-100 text-amber-700',
            description: 'ล็อกว่าสาขาไหนเบิกได้จากพื้นที่เก็บไหน'
        },
        {
            title: 'ตั้งค่าหมวดสินค้า',
            icon: 'layers',
            category: 'สต๊อกและการผลิต',
            path: '/admin/settings/stock-categories',
            color: 'bg-sky-100 text-sky-600'
        },
        {
            title: 'ระบบสต๊อกสินค้า',
            icon: 'box',
            category: 'สต๊อกและการผลิต',
            path: '/inventory',
            color: 'bg-violet-100 text-violet-600',
            description: 'การเคลื่อนไหว • บัตรคุมสต๊อก • ยอดคงเหลือ • Stock Variance'
        },
        {
            title: 'จุดสั่งผลิต (ROP)',
            icon: 'chart',
            category: 'สต๊อกและการผลิต',
            path: '/inventory/rop',
            color: 'bg-indigo-100 text-indigo-600',
            description: 'กำหนดจุดเตือนเมื่อคงเหลือต่ำกว่าค่าที่ตั้งไว้'
        },
        {
            title: 'ตั้งค่าการเดินซื้อของ',
            icon: 'shopping-cart',
            category: 'จัดซื้อและผู้ขาย',
            path: '/admin/settings/purchase-walk',
            color: 'bg-emerald-100 text-emerald-600'
        },
        {
            title: 'ตั้งค่าสูตรเมนู(เมนูขายหน้าร้าน)',
            icon: 'clipboard',
            category: 'สต๊อกและการผลิต',
            path: '/admin/settings/recipes',
            color: 'bg-cyan-100 text-cyan-600'
        },
        {
            title: 'ตั้งค่าสูตรเมนู(สำหรับแปรรูปสินค้า)',
            icon: 'clipboard',
            category: 'สต๊อกและการผลิต',
            path: '/admin/settings/production-transform-recipes',
            color: 'bg-sky-100 text-sky-700'
        },
        {
            title: 'ตั้งค่าแปลงหน่วย',
            icon: 'calculator',
            category: 'สินค้าและหน่วย',
            path: '/admin/settings/unit-conversions',
            color: 'bg-rose-100 text-rose-600'
        },
        {
            title: 'ขนาดลังตอนรับของ',
            icon: 'calculator',
            category: 'จัดซื้อและผู้ขาย',
            path: '/admin/settings/purchase-packs',
            color: 'bg-orange-100 text-orange-600',
            description: 'สโตร์นับรับของเป็นลัง/แพ็คได้ สต็อกยังเป็นหน่วยเดิม'
        },
        {
            title: 'ส่วนต่างนับปิดร้าน',
            icon: 'chart',
            category: 'สต๊อกและการผลิต',
            path: '/inventory/close-variance',
            color: 'bg-red-100 text-red-600',
            description: 'ยอดนับจริงเทียบยอดระบบหลังตัดขาย ติดลบ = ของหาย'
        },
        {
            title: 'รายงานใช้วัตถุดิบ',
            icon: 'chart',
            category: 'รายงาน',
            path: '/admin/settings/usage-report',
            color: 'bg-teal-100 text-teal-600'
        },
        {
            title: 'รายงานยอดขาย',
            icon: 'chart',
            category: 'รายงาน',
            path: '/admin/settings/sales-report',
            color: 'bg-amber-100 text-amber-600'
        },
        {
            title: 'รายงานราคาสินค้า',
            icon: 'chart',
            category: 'รายงาน',
            path: '/admin/settings/price-report',
            color: 'bg-lime-100 text-lime-600'
        },
        {
            title: 'รายงานการซื้อของ',
            icon: 'chart',
            category: 'รายงาน',
            path: '/admin/settings/purchase-report',
            color: 'bg-blue-100 text-blue-600'
        },
        {
            title: 'สถานะกลางคำสั่งซื้อ',
            icon: 'clipboard',
            category: 'จัดซื้อและผู้ขาย',
            path: '/admin/settings/purchase-order-status',
            color: 'bg-slate-100 text-slate-700',
            description: 'ตรวจสั่งซื้อ เดินซื้อ ใส่ราคา และรับสินค้าในรายการเดียว'
        },
        {
            title: 'แจ้งเตือน (LINE/Discord)',
            icon: 'bell',
            category: 'การแจ้งเตือน',
            path: '/admin/settings/line-notifications',
            color: 'bg-red-100 text-red-600'
        },
        {
            title: 'สินค้าแผนกสำหรับสั่งของ',
            icon: 'layers',
            category: 'จัดซื้อและผู้ขาย',
            path: '/admin/settings/department-products',
            color: 'bg-violet-100 text-violet-600'
        }
    ];

    if (isSuperAdmin) {
        menus.push({
            title: 'รายงานเฉพาะ',
            icon: 'chart',
            category: 'รายงาน',
            path: '/admin/reports',
            color: 'bg-fuchsia-100 text-fuchsia-600',
            description: 'รายงานเคลื่อนไหว เช็คสต็อก รับสินค้า และแปรรูปสินค้า'
        });
    }

    const terms = query.trim().toLowerCase().split(/\s+/);
    const matches = menus.filter(menu => {
        const text = [menu.category, menu.title, menu.description, menu.path].join(' ').toLowerCase();
        return terms.every(term => text.includes(term));
    });
    const categories = [...new Set(menus.map(menu => menu.category))];
    const visible = matches.filter(menu => !category || menu.category === category);
    const reset = () => {
        setCategory('');
        setQuery('');
    };

    return (
        <Layout>
            <div className="max-w-6xl mx-auto space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h1 className="text-2xl font-bold text-gray-900">ตั้งค่าระบบ</h1>
                    <div className="relative w-full sm:max-w-sm">
                        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
                            aria-label="ค้นหาเมนูตั้งค่า" placeholder="ค้นหาเมนู เช่น หน่วยสินค้า ผู้ขาย"
                            className="min-h-11 w-full rounded-xl border border-gray-300 bg-white px-4 focus:ring-2 focus:ring-blue-500" />
                    </div>
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label="หมวดการตั้งค่า">
                    {['', ...categories].map(name => (
                        <button key={name} type="button" aria-pressed={category === name}
                            onClick={() => setCategory(name)}
                            className={`min-h-11 rounded-full px-3 text-sm font-medium border ${category === name
                                ? 'bg-blue-700 border-blue-700 text-white'
                                : 'bg-white border-gray-200 text-gray-700 hover:border-blue-400'}`}>
                            {name || 'ทั้งหมด'} <span className="ml-1 text-xs">{matches.filter(item => !name || name === item.category).length}</span>
                        </button>
                    ))}
                </div>
                <div className="flex items-center justify-between text-sm text-gray-600">
                    <span role="status">แสดง {visible.length} จาก {menus.length} เมนู</span>
                    {(query || category) && <button type="button" className="font-medium text-blue-700 underline" onClick={reset}>ล้างตัวกรอง</button>}
                </div>
                {!visible.length && <p className="rounded-xl bg-white p-8 text-center">ไม่พบเมนู ลองเปลี่ยนคำค้นหรือเลือกทุกหมวด</p>}
                {categories.map(name => {
                    const items = visible.filter(menu => menu.category === name);
                    if (!items.length) return null;
                    return (
                        <section key={name}>
                            <h2 className="mb-3 text-lg font-semibold text-gray-900">{name}</h2>
                            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                                {items.map(menu => (
                                    <Link key={menu.path} to={menu.path} state={{ settings: { query, category } }}
                                        className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 hover:border-blue-400 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-blue-500">
                                        <span className={`shrink-0 rounded-xl p-3 ${menu.color}`}>
                                            <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                {(iconPaths[menu.icon] || iconPaths.chart).map((path, index) => (
                                                    <path key={index} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path} />
                                                ))}
                                            </svg>
                                        </span>
                                        <div className="min-w-0 flex-1">
                                            <h3 className="font-semibold text-gray-900">{menu.title}</h3>
                                            {menu.description && <p className="mt-1 text-sm text-gray-600">{menu.description}</p>}
                                        </div>
                                        <span aria-hidden="true" className="text-xl text-gray-400">›</span>
                                    </Link>
                                ))}
                            </div>
                        </section>
                    );
                })}
            </div>
        </Layout>
    );
};
