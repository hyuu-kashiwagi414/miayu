// Miayu 設定のひな形
// GitHub Actions がデプロイのときに config.js を自動で作ります（README参照）。
// 手元で試すときだけ、このファイルを config.js にコピーして値を入れてください。
// anon key は公開されても問題のない鍵です（データは行ごとの権限で守られています）。
window.MIAYU_CONFIG = {
  supabaseUrl: "https://xxxxxxxx.supabase.co",
  supabaseAnonKey: "ここに anon public key"
};
