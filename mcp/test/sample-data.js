// Test için örnek DIGICAD verisi (gerçek veri değil)
'use strict';
module.exports = function sample() {
  return {
    meta: { admins: { ADMINUID1: true }, owner: 'ADMINUID1' },
    db: { digicad: {
      doctors: {
        101: { id: 101, name: 'Ceyo Dent Diş Kliniği', phone: '05551112233', username: 'ceyo', password: 'GIZLI-SIFRE', email: 'ceyo@example.com', prices: {} },
        102: { id: 102, name: 'Dt. Mehmet Öztürk', phone: '05552223344', password: 'x2' },
        103: { id: 103, name: 'Gülüş Ağız ve Diş Sağlığı Polikliniği', phone: '' },
        104: { id: 104, name: 'Ceyhan Dental', phone: '' }
      },
      jobs: {
        1765000000001: { id: 1765000000001, drId: 101, drName: 'Ceyo Dent', patient: 'AYŞE KAYA', type: 'Zirkonya Kron', price: 2500, qty: 2, currency: 'TRY', dateout: '2026-12-15', status: 'Üretimde', techId: 7, techName: 'Ali', mill: { state: 'machine' }, approvedAt: '2026-12-10T09:00:00.000Z', deleted: false },
        1765000000002: { id: 1765000000002, drId: 101, patient: 'Şükrü Çelik', type: 'E-max', price: 3000, qty: 1, currency: 'TRY', dateout: '2026-12-20', status: 'Tasarımda', techId: 8, techName: 'Veli', designStatus: 'submitted', deleted: false },
        1765000000003: { id: 1765000000003, drId: 101, patient: 'Ayşe Kaya', type: 'Geçici', price: 500, currency: 'TRY', dateout: '2026-11-01', status: 'Tamamlandı', deliveredAt: '2026-11-02T10:00:00Z', completedAt: '2026-11-01T15:00:00Z', deleted: false },
        1765000000004: { id: 1765000000004, drId: 101, patient: 'Can Yılmaz', type: 'Kron', price: 100, currency: 'USD', dateout: '2026-12-01', status: 'Tamamlandı', deleted: false },
        1765000000005: { id: 1765000000005, drId: 101, patient: 'Silinen Hasta', type: 'Kron', price: 999, currency: 'TRY', status: 'Tamamlandı', deleted: true },
        1765000000006: { id: 1765000000006, drId: 101, patient: 'Eski Dönem', type: 'Kron', price: 4000, currency: 'TRY', status: 'Tamamlandı', closureId: 1764000000000, deleted: false },
        1764000000001: { id: 1764000000001, drId: 101, patient: 'Devreden Bakiye', type: 'devir', price: 1500, qty: 1, currency: 'TRY', status: 'Tamamlandı', isCarryForward: true, carriedFromClosureId: 1764000000000, deleted: false },
        1765000000007: { id: 1765000000007, drId: 102, patient: 'Zeynep Arslan', type: 'İmplant üstü', price: 6000, qty: 1, currency: 'TRY', dateout: '2026-12-18', status: 'Tamamlama Onayı', techId: 7, techName: 'Ali', deleted: false },
        1765000000008: { id: 1765000000008, drId: 102, patient: 'Ali Veli', type: 'Kron', price: 1000, qty: 0, currency: 'TRY', status: 'Tamamlandı', deleted: false }
      },
      pendingJobs: {
        1766000000001: { id: 1766000000001, drId: 101, patient: 'Murat Demir', type: 'Köprü', price: 7500, qty: 1, currency: 'TRY', dateout: '2026-12-25' }
      },
      doctorSubmissions: {
        1766000000100: { id: 1766000000100, drId: 103, patient: 'Elif Şahin', jobType: 'Kron', status: 'Yeni', createdAt: '2026-12-18T08:00:00Z' },
        1766000000101: { id: 1766000000101, drId: 101, patient: 'Ayşe Kaya', jobType: 'Kron', status: 'Aktarıldı' }
      },
      payments: {
        1765100000001: { id: 1765100000001, drId: 101, amount: 2000, currency: 'TRY', date: '2026-12-05', note: 'Havale', collectorName: 'Taylan' },
        1765100000002: { id: 1765100000002, drId: 101, amount: 40, currency: 'USD', date: '2026-12-06' },
        1764100000001: { id: 1764100000001, drId: 101, amount: 2500, currency: 'TRY', date: '2026-10-01', closureId: 1764000000000 }
      },
      statementClosures: {
        1764000000000: { id: 1764000000000, drId: 101, closedAt: '2026-10-31T12:00:00.000Z', jobTotal: { TRY: 4000, USD: 0, EUR: 0 }, paymentTotal: { TRY: 2500, USD: 0, EUR: 0 }, balance: { TRY: 1500, USD: 0, EUR: 0 }, carriedForward: true }
      }
    } }
  };
};
