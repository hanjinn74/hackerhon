// server.jsx
require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise'); //npm install mysql2 만함
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

const app = express();
app.use(express.json());
app.use(cookieParser());

const {
  DB_HOST, DB_USER, DB_PASS, DB_NAME,
  JWT_SECRET, JWT_EXPIRES_IN, PORT = 4000
} = process.env;


/* const db = mysql.createConnection({
  host: 'localhost',
  user: 'root',        // MySQL 사용자명
  password: '1234', // MySQL 비밀번호
  database: '데이터베이스명'
});
 */
// MySQL pool
const db = mysql.createPool({
  host: DB_HOST || 'localhost',
  user: DB_USER || 'root',
  password: DB_PASS || '1234',
  database: DB_NAME || 'chatbot_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// DB 초기화: 테이블이 없으면 생성
async function initDb() {
  await db.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
  await db.query(`USE \`${DB_NAME}\``);

  await db.query(`
  CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(50) NOT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    profile_img VARCHAR(255) DEFAULT NULL,
    join_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_login DATETIME DEFAULT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
  CREATE TABLE IF NOT EXISTS chatbot_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    message TEXT NOT NULL,
    response TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
  CREATE TABLE IF NOT EXISTS user_settings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    theme_mode ENUM('light', 'dark') DEFAULT 'light',
    language VARCHAR(10) DEFAULT 'ko',
    notification_enabled BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  console.log('DB initialized');
}

// JWT 미들웨어
function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN || '7d' });
}

function authMiddleware(req, res, next) {
  // 우선 Authorization 헤더의 Bearer 토큰 사용, 없다면 쿠키 'token' 사용
  const auth = req.headers.authorization;
  const token = auth && auth.startsWith('Bearer ') ? auth.split(' ')[1] : req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // { id, username, ... }
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

/*  */

// 로그아웃 (클라이언트 측에서 쿠키 제거 가능하게)
app.post('/api/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ success: true });
});

// 마이페이지 조회: 프로필 + 최근 챗 로그 + 설정
app.get('/api/mypage', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const [[profileRows]] = await db.query('SELECT name, email, profile_img, join_date, last_login FROM users WHERE id = ?', [userId]);
    if (!profileRows) return res.status(404).json({ error: '유저 없음' });

    const [chatLogs] = await db.query(
      'SELECT id, message, response, created_at FROM chatbot_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
      [userId]
    );

    const [settingsRows] = await db.query('SELECT theme_mode, language, notification_enabled FROM user_settings WHERE user_id = ?', [userId]);

    res.json({
      profile: profileRows,
      recentChats: chatLogs,
      settings: settingsRows[0] || null
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '서버 오류' });
  }
});

// 마이페이지 프로필 수정 (이메일/이름/프로필이미지)
app.put('/api/mypage', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const { name, email, profile_img } = req.body;
    // 간단히 받은 값만 업데이트
    await db.query(
      'UPDATE users SET name = COALESCE(?, name), email = COALESCE(?, email), profile_img = COALESCE(?, profile_img) WHERE id = ?',
      [name, email, profile_img, userId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    // 이메일 중복 같은 DB 에러 처리 권장
    res.status(500).json({ error: '서버 오류' });
  }
});

// 챗 로그 추가
app.post('/api/chat', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const { message, response: botResponse } = req.body;
    if (!message || !botResponse) return res.status(400).json({ error: 'message와 response 필요' });

    const [result] = await db.query(
      'INSERT INTO chatbot_logs (user_id, message, response) VALUES (?, ?, ?)',
      [userId, message, botResponse]
    );
    res.json({ success: true, logId: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '서버 오류' });
  }
});

// 챗 로그 조회 (전체 또는 페이징)
app.get('/api/chat', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    const [rows] = await db.query(
      'SELECT id, message, response, created_at FROM chatbot_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [userId, limit, offset]
    );
    res.json({ chats: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '서버 오류' });
  }
});

// 설정 조회/수정
app.get('/api/settings', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await db.query('SELECT theme_mode, language, notification_enabled FROM user_settings WHERE user_id = ?', [userId]);
    res.json(rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '서버 오류' });
  }
});

app.put('/api/settings', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const { theme_mode, language, notification_enabled } = req.body;
    // 업데이트 (없으면 기존값 유지)
    await db.query(
      `UPDATE user_settings
       SET theme_mode = COALESCE(?, theme_mode),
           language = COALESCE(?, language),
           notification_enabled = COALESCE(?, notification_enabled)
       WHERE user_id = ?`,
      [theme_mode, language, notification_enabled, userId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '서버 오류' });
  }
});

// 서버 시작 전 DB 초기화
(async () => {
  try {
    await initDb();
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  } catch (err) {
    console.error('Failed to start server', err);
    process.exit(1);
  }
})();
//비밀번호 변경 코드 만들어야됨

