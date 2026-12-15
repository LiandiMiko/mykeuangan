// Isi dari Supabase → Settings → API Keys.
// Publishable key (sb_publishable_...) memang publik (aman dipasang
// di frontend) karena data dilindungi Row Level Security.
// JANGAN pernah memasukkan secret key (sb_secret_...) atau
// service_role key di sini — itu kunci master server.
// Selama publishable key belum dibuat, SUPABASE_ANON_KEY legacy
// masih diterima kode sebagai cadangan (lihat docs/ROTASI-KUNCI.md).
window.APP_CONFIG = {
  SUPABASE_URL: 'https://GANTI-PROJECT-REF.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'GANTI-DENGAN-PUBLISHABLE-KEY'
};
