const Database = require('better-sqlite3');
const db = new Database(process.env.SQLITE_DB_PATH);

// Create table if not exists
db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT,
        title TEXT NOT NULL,
        email TEXT,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        capacity INTEGER NOT NULL,
        attendance INTEGER DEFAULT 0,
        description TEXT NOT NULL,
        address TEXT NOT NULL,
        manage_code TEXT
    )
`)

db.exec(`
    CREATE TABLE IF NOT EXISTS attendees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        name TEXT,
        email TEXT,
        attendance_code TEXT,
        FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
    )
`)

module.exports = db;
